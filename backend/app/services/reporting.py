"""Tabelas (Pandas) a partir dos golpes: exportação CSV e resumo por tipo."""

from __future__ import annotations

import io

import pandas as pd

COLUMNS = [
    "id", "fighter", "type", "segment", "side", "tStart", "tPeak", "tEnd", "durationMs", "timeToPeakMs",
    "peakSpeed", "meanSpeed", "peakAccel", "displacementM", "straightness", "heightRelHipM", "confidence",
    "targetProximity", "nearTarget", "flags", "falsePositive",
]
POWER_COLUMNS = ["effectiveMassKg", "momentum", "kineticEnergyJ", "meanPowerW", "accelForceN", "momentumPerKg"]


def strikes_to_dataframe(strikes: list) -> pd.DataFrame:
    """Uma linha por golpe. ``type`` é o tipo corrigido na revisão (``manualType``) quando existir."""
    rows = []
    for s in strikes:
        row = {c: s.get(c) for c in COLUMNS}
        if s.get("manualType") is not None:
            row["type"] = s["manualType"]
        row["flags"] = ";".join(s.get("flags") or [])
        for c in POWER_COLUMNS:
            row[c] = (s.get("power") or {}).get(c)
        rows.append(row)
    return pd.DataFrame(rows, columns=COLUMNS + POWER_COLUMNS)


def strikes_to_csv(strikes: list) -> str:
    buf = io.StringIO()
    strikes_to_dataframe(strikes).to_csv(buf, index=False)
    return buf.getvalue()


def summary_dataframe(strikes: list, include_flagged: bool = False) -> pd.DataFrame:
    """Contagem e médias por tipo, ignorando falsos positivos (e golpes com flags, por padrão)."""
    df = strikes_to_dataframe(strikes)
    if df.empty:
        return df
    df = df[df["falsePositive"] != True]  # noqa: E712 - None/False entram
    if not include_flagged:
        df = df[df["flags"] == ""]
    return (
        df.groupby("type", sort=False)
        .agg(count=("id", "size"), meanPeakSpeed=("peakSpeed", "mean"), maxPeakSpeed=("peakSpeed", "max"),
             meanMomentum=("momentum", "mean"), maxMomentum=("momentum", "max"), meanEnergyJ=("kineticEnergyJ", "mean"))
    )
