"""
Índices de potência a partir da VELOCIDADE medida de cada golpe. Equivalente a ``powerIndex.js``.

LEIA ANTES DE USAR: vídeo comum mede movimento, não impacto. Este módulo entrega

* momentum (kg·m/s)       = massa efetiva × velocidade de pico
* energia cinética (J)    = ½ × massa efetiva × velocidade²
* potência média (W)      = energia / tempo de aceleração
* força de aceleração (N) = massa efetiva × aceleração de pico do segmento

São ÍNDICES do golpe, bons para comparar o mesmo atleta ao longo do tempo e atletas entre si.
A "força de aceleração" NÃO é a força de impacto (que depende do tempo de contato e da rigidez
do alvo, invisíveis ao vídeo). Para estimar força de impacto em Newtons é preciso calibrar com
sensor (``fit_impact_models``) e só usar ``predict_impact_force`` dentro da faixa calibrada.
"""

from __future__ import annotations

import math
from typing import Optional

#: Fração da massa corporal de cada segmento (Leva, 1996, ajuste de Zatsiorsky), por lado.
ANTHROPOMETRY = {
    "male": {"upperArm": 0.0271, "forearm": 0.0162, "hand": 0.0061, "thigh": 0.1416, "shank": 0.0433, "foot": 0.0137},
    "female": {"upperArm": 0.0255, "forearm": 0.0138, "hand": 0.0056, "thigh": 0.1478, "shank": 0.0481, "foot": 0.0129},
}

#: Peso de cada segmento na "massa efetiva" do golpe. Coeficientes INICIAIS (aproximações
#: razoáveis, não valores medidos): ajuste na validação com sensor. Sobrescrevíveis por ``weights``.
EFFECTIVE_MASS_WEIGHTS = {
    "hand": {"hand": 1.0, "forearm": 0.8, "upperArm": 0.4},
    "foot": {"foot": 1.0, "shank": 0.8, "thigh": 0.4},
    "knee": {"thigh": 1.0, "shank": 0.7, "foot": 0.7},
}


def validate_athlete(athlete: Optional[dict]) -> None:
    mass = athlete.get("massKg") if athlete else None
    if not (mass is not None and 30 <= mass <= 200):
        raise ValueError("Informe athlete.massKg em kg (entre 30 e 200)")
    if athlete.get("sex") not in ANTHROPOMETRY:
        raise ValueError('athlete.sex deve ser "male" ou "female"')


def effective_mass(group: str, athlete: dict, weights: Optional[dict] = None) -> float:
    """Massa efetiva (kg) do segmento que golpeia (``group``: "hand", "foot" ou "knee")."""
    validate_athlete(athlete)
    weights = weights or EFFECTIVE_MASS_WEIGHTS
    w = weights.get(group)
    if not w:
        raise ValueError(f"Grupo de golpe desconhecido: {group}")
    table = ANTHROPOMETRY[athlete["sex"]]
    m = 0.0
    for segment, factor in w.items():
        m += table[segment] * athlete["massKg"] * factor
    return m


def compute_power_metrics(strike: dict, athlete: dict, weights: Optional[dict] = None) -> dict:
    """Índices de um golpe (saída do detector)."""
    validate_athlete(athlete)
    m = effective_mass(strike["group"], athlete, weights)
    v = strike["peakSpeed"]
    energy = 0.5 * m * v * v
    t_accel = strike["timeToPeakMs"] / 1000
    return {
        "effectiveMassKg": m,
        "momentum": m * v,
        "kineticEnergyJ": energy,
        "meanPowerW": energy / t_accel if t_accel > 0 else math.nan,
        "accelForceN": m * strike["peakAccel"],
        "momentumPerKg": (m * v) / athlete["massKg"],  # compara atletas de pesos diferentes
    }


def add_power_metrics(strikes: list, athlete: dict, weights: Optional[dict] = None) -> list:
    """Acrescenta ``power`` a cada golpe, sem alterar os dicionários originais."""
    return [{**s, "power": compute_power_metrics(s, athlete, weights)} for s in strikes]


def summarize_by_type(strikes: list, include_flagged: bool = False) -> dict:
    """Resumo por tipo (dashboard): quantidade, médias e máximos.

    Ignora falsos positivos marcados e golpes com flags de baixa confiabilidade (a menos que
    ``include_flagged``). Usa o tipo corrigido manualmente (``manualType``) quando existir.
    """
    groups: dict = {}
    for s in strikes:
        if s.get("falsePositive"):
            continue
        if not include_flagged and s.get("flags"):
            continue
        manual = s.get("manualType")
        groups.setdefault(manual if manual is not None else s["type"], []).append(s)

    out = {}
    for typ, lst in groups.items():
        has_power = all(s.get("power") for s in lst)

        def mean(f):
            return sum(f(s) for s in lst) / len(lst)

        out[typ] = {
            "count": len(lst),
            "meanPeakSpeed": mean(lambda s: s["peakSpeed"]),
            "maxPeakSpeed": max(s["peakSpeed"] for s in lst),
            "meanMomentum": mean(lambda s: s["power"]["momentum"]) if has_power else math.nan,
            "maxMomentum": max(s["power"]["momentum"] for s in lst) if has_power else math.nan,
            "meanEnergyJ": mean(lambda s: s["power"]["kineticEnergyJ"]) if has_power else math.nan,
        }
    return out


# ------------------------------------------------------------------ #
# Calibração com sensor: estimativa de força de impacto               #
# ------------------------------------------------------------------ #


def _fit_log_log(samples: list, min_samples: int) -> Optional[dict]:
    if len(samples) < min_samples:
        return None
    x = [math.log(s["momentum"]) for s in samples]
    y = [math.log(s["forceN"]) for s in samples]
    n = len(samples)
    mx = sum(x) / n
    my = sum(y) / n
    sxx = sxy = syy = 0.0
    for i in range(n):
        sxx += (x[i] - mx) ** 2
        sxy += (x[i] - mx) * (y[i] - my)
        syy += (y[i] - my) ** 2
    if sxx < 1e-9:
        return None  # sem variação de momentum: modelo indefinido
    b = sxy / sxx
    ln_a = my - b * mx
    sse = sum((y[i] - (ln_a + b * x[i])) ** 2 for i in range(n))
    moms = [s["momentum"] for s in samples]
    return {
        "a": math.exp(ln_a),
        "b": b,
        "n": n,
        "r2": 1 - sse / syy if syy > 0 else math.nan,
        "sigmaLog": math.sqrt(sse / (n - 2)) if n > 2 else math.nan,
        "momentumRange": [min(moms), max(moms)],
    }


def fit_impact_models(samples: list, min_samples: int = 8) -> dict:
    """Ajusta, em log-log, ``força_impacto = a × momentum^b`` com golpes cuja força real foi medida.

    ``samples``: ``[{"type", "momentum", "forceN"}]`` (forceN = PICO medido no sensor).
    Devolve ``{"global": modelo|None, "byType": {tipo: modelo}}``.
    """
    clean = [
        s
        for s in samples
        if s["momentum"] > 0 and s["forceN"] > 0 and math.isfinite(s["momentum"]) and math.isfinite(s["forceN"])
    ]
    by_type = {}
    for t in dict.fromkeys(s["type"] for s in clean):
        m = _fit_log_log([s for s in clean if s["type"] == t], min_samples)
        if m:
            by_type[t] = m
    return {"global": _fit_log_log(clean, min_samples), "byType": by_type}


def predict_impact_force(models: dict, strike: dict) -> Optional[dict]:
    """Estima a força de impacto (N) a partir do modelo calibrado (do tipo, senão o global).

    ``lowN``/``highN``: faixa aproximada de 95% (erro típico do modelo em escala log).
    """
    if not strike.get("power"):
        raise ValueError("Aplique addPowerMetrics() antes de predictImpactForce()")
    type_model = models["byType"].get(strike["type"])
    model = type_model or models.get("global")
    if not model:
        return None

    p = strike["power"]["momentum"]
    force = model["a"] * math.pow(p, model["b"])
    sigma = model["sigmaLog"]
    spread = math.exp(1.96 * sigma) if sigma is not None and math.isfinite(sigma) else math.nan

    warnings = []
    lo, hi = model["momentumRange"]
    if p < lo * 0.8 or p > hi * 1.2:
        warnings.append("Golpe fora da faixa usada na calibração: estimativa extrapolada, pouco confiável.")
    if not type_model:
        warnings.append(f'Sem modelo específico para "{strike["type"]}": usado o modelo geral.')
    if model["r2"] < 0.5:
        warnings.append("Modelo com ajuste fraco (R² < 0,5): trate o valor apenas como ordem de grandeza.")

    return {
        "forceN": force,
        "lowN": force / spread,
        "highN": force * spread,
        "model": strike["type"] if type_model else "global",
        "warnings": warnings,
    }
