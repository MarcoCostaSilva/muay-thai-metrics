"""
Equivalência Python x JavaScript.

``fixtures/golden_js.json`` foi gerado pelo núcleo JS de referência (``reference/js-core``,
``node tools/gen_golden.mjs``) sobre dados sintéticos determinísticos. Aqui os MESMOS dados são
gerados em Python (``helpers.py`` é um porte exato de ``helpers.js``) e todos os resultados são
comparados: inteiros, textos e booleanos exatamente; números com tolerância relativa de 1e-9
(diferença de ponto flutuante entre as bibliotecas matemáticas).
"""

import json
import math
import unittest
from pathlib import Path

import numpy as np

from mtm_core.calibration import (
    calibrate, calibrate_from_height, calibrate_from_reference, height_ratio_from_reference,
)
from mtm_core.kinematics import default_window, joint_kinematics, smooth_derivatives
from mtm_core.landmarks import LM
from mtm_core.power_index import (
    add_power_metrics, compute_power_metrics, effective_mass, fit_impact_models, predict_impact_force,
    summarize_by_type,
)
from mtm_core.strike_detector import detect_strikes, estimate_facing, kick_height_label
from mtm_core.tracker import (
    annotate_target_proximity, best_preview_index, box_at, facing_from_opponent, track_fighters, track_to_series,
)

from mtm_core.series import Frame, PoseSeries

from .helpers import H, MPP, W, bump, extension_for, make_fight, wrist_series

GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "golden_js.json").read_text(encoding="utf-8"))
RTOL = 1e-9


def eq(py, js, path="$", rtol=RTOL, atol=1e-9):
    """Compara um resultado Python com o do JS (``None`` do JSON = NaN/Infinity/null do JS)."""
    if js is None:
        ok = py is None or (isinstance(py, (float, np.floating)) and not math.isfinite(py))
        assert ok, f"{path}: JS null, Python {py!r}"
    elif isinstance(js, bool):
        assert py is js or bool(py) == js and isinstance(py, (bool, np.bool_)), f"{path}: {py!r} != {js!r}"
    elif isinstance(js, (int, float)):
        assert isinstance(py, (int, float, np.integer, np.floating)) and not isinstance(py, bool), f"{path}: tipo {py!r}"
        assert math.isfinite(py), f"{path}: Python não finito ({py}), JS {js}"
        assert abs(py - js) <= atol + rtol * abs(js), f"{path}: {py!r} != {js!r}"
    elif isinstance(js, str):
        assert py == js, f"{path}: {py!r} != {js!r}"
    elif isinstance(js, list):
        py = list(py)
        assert len(py) == len(js), f"{path}: tamanho {len(py)} != {len(js)}"
        for i, (a, b) in enumerate(zip(py, js)):
            eq(a, b, f"{path}[{i}]", rtol, atol)
    elif isinstance(js, dict):
        assert isinstance(py, dict), f"{path}: esperado dict, veio {type(py)}"
        assert set(py) == set(js), f"{path}: chaves diferentes: só Python {set(py) - set(js)}, só JS {set(js) - set(py)}"
        for k in js:
            eq(py[k], js[k], f"{path}.{k}", rtol, atol)
    else:
        raise AssertionError(f"{path}: tipo JSON inesperado {type(js)}")


def checksum(series):
    s, nulls = 0.0, 0
    for f in series.frames:
        if f is None:
            nulls += 1
        elif f.poses is not None:
            for p in f.poses:
                s += float(p.landmarks.sum())
        else:
            s += float(f.landmarks.sum())
    return {"sum": s, "nulls": nulls, "frames": len(series.frames)}


def err(fn):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}


class NumericEquivalence(unittest.TestCase):
    def test_default_window(self):
        for fps, w in GOLDEN["defaultWindow"].items():
            self.assertEqual(default_window(float(fps)), w, f"fps {fps}")

    def test_smooth_derivatives(self):
        g = GOLDEN["smooth"]
        t = np.array(g["t"])
        v = np.array([np.nan if x is None else x for x in g["v"]])
        for key, exp in g["cases"].items():
            w, o = map(int, key.split(","))
            val, d1, d2 = smooth_derivatives(t, v, w, o)
            eq(val, exp["value"], f"value[{key}]", rtol=1e-7, atol=1e-8)
            eq(d1, exp["d1"], f"d1[{key}]", rtol=1e-7, atol=1e-7)
            eq(d2, exp["d2"], f"d2[{key}]", rtol=1e-7, atol=1e-5)


class WristEquivalence(unittest.TestCase):
    CASES = {
        "clean240_fast_back": dict(fps=240, strikes=[{"t0": 0.4, "L": extension_for(7.5, 0.12), "dOut": 0.12, "dBack": 0.08}]),
        "clean120_two": dict(fps=120, duration=1.6, strikes=[
            {"t0": 0.3, "L": extension_for(7.5, 0.12), "dOut": 0.12, "dBack": 0.12},
            {"t0": 0.7, "L": extension_for(7.5, 0.12), "dOut": 0.12, "dBack": 0.12}]),
        "clean60": dict(fps=60, strikes=[{"t0": 0.4, "L": extension_for(7.5, 0.12), "dOut": 0.12, "dBack": 0.3}]),
        "clean30": dict(fps=30, strikes=[{"t0": 0.4, "L": extension_for(7.5, 0.12), "dOut": 0.12, "dBack": 0.3}]),
        "slow120": dict(fps=120, strikes=[{"t0": 0.4, "L": extension_for(1, 0.4), "dOut": 0.4, "dBack": 0.4}]),
        "noisy240": dict(fps=240, duration=2.0, noise_px=1.5, seed=9, strikes=[
            {"t0": 0.4, "L": extension_for(8, 0.14), "dOut": 0.14, "dBack": 0.1},
            {"t0": 1.1, "L": extension_for(6, 0.16), "dOut": 0.16, "dBack": 0.12}]),
    }

    def test_cinematica_e_golpes_de_cada_cenario(self):
        for name, kw in self.CASES.items():
            with self.subTest(name):
                g = GOLDEN["wrist"][name]
                s = wrist_series(**kw)
                eq(checksum(s), g["checksum"], "checksum")
                k = joint_kinematics(s, LM.LEFT_WRIST, meters_per_pixel=MPP)
                for field in ("t", "x", "y", "speed"):
                    eq(getattr(k, field), g["kin"][field], f"kin.{field}", rtol=1e-8, atol=1e-8)
                eq(k.accel, g["kin"]["accel"], "kin.accel", rtol=1e-7, atol=1e-5)
                det = detect_strikes(s, meters_per_pixel=MPP, facing=1)
                eq(det, g["detection"], "detection", rtol=1e-7, atol=1e-6)


def limb_series(kind, fps=120, dur=1.4):
    """Espelho de ``limbSeries`` do gen_golden.mjs."""
    from mtm_core._jsmath import js_round

    frames = []
    for i in range(js_round(fps * dur)):
        t = i / fps
        lm = np.zeros((33, 4)); lm[:, 0] = 0.5; lm[:, 1] = 0.5; lm[:, 3] = 1

        def put(j, xm, ym):
            lm[j] = [0.4 + xm / MPP / W, 0.5 + ym / MPP / H, 0, 1]

        s = bump(t, 0.4, 0.15) - bump(t, 0.55, 0.2)
        if kind == "knee":
            put(LM.LEFT_KNEE, 0.55 * s, -0.3 * s); put(LM.LEFT_ANKLE, 0.3 * s, -0.15 * s); put(LM.RIGHT_WRIST, 0.3 * s, 0)
        elif kind == "kick":
            put(LM.LEFT_ANKLE, 1.0 * s, -0.5 * s); put(LM.LEFT_KNEE, 0.5 * s, -0.2 * s); put(LM.RIGHT_WRIST, 0.3 * s, 0)
        elif kind == "teep":
            put(LM.RIGHT_ANKLE, 0.9 * s, -0.45 * s); put(LM.RIGHT_KNEE, 0.1 * s, -0.05 * s)
        elif kind == "closepunches":
            a = bump(t, 0.3, 0.08) - bump(t, 0.38, 0.05)
            b = bump(t, 0.47, 0.08) - bump(t, 0.55, 0.05)
            put(LM.LEFT_WRIST, 0.5 * a + 0.5 * b, 0)
        elif kind == "kickhand":
            put(LM.LEFT_ANKLE, 1.0 * s, -0.5 * s); put(LM.RIGHT_WRIST, 0.6 * s, 0)
        elif kind == "backshort":
            put(LM.RIGHT_WRIST, -0.21 * (bump(t, 0.4, 0.08) - bump(t, 0.48, 0.3)), 0)
        elif kind == "backwards":
            put(LM.RIGHT_WRIST, -0.55 * (bump(t, 0.4, 0.12) - bump(t, 0.52, 0.3)), 0)
        frames.append(Frame(t=t, landmarks=lm))
    return PoseSeries(fps=fps, width=W, height=H, duration=dur, frames=frames)


class LimbOverlapEquivalence(unittest.TestCase):
    def test_sobreposicao_de_membros_limiares_base_e_direcao(self):
        for kind in ("knee", "kick", "teep", "closepunches", "backwards", "kickhand", "backshort"):
            with self.subTest(kind):
                g = GOLDEN["limbs"][kind]
                s = limb_series(kind)
                eq(checksum(s), g["checksum"], "checksum")
                eq(detect_strikes(s, meters_per_pixel=MPP, facing=1), g["orthodox"], "orthodox", rtol=1e-7, atol=1e-6)
                eq(detect_strikes(s, meters_per_pixel=MPP, facing=1, stance="southpaw"), g["southpaw"], "southpaw", rtol=1e-7, atol=1e-6)
                eq(detect_strikes(s, meters_per_pixel=MPP, facing=-1, stance="unknown",
                                  thresholds={"hand": 1.5, "foot": 2.0, "knee": 1.5}), g["unknownFacingLeft"], "unknown", rtol=1e-7, atol=1e-6)
                eq(detect_strikes(s, meters_per_pixel=MPP), g["estimated"], "estimated", rtol=1e-7, atol=1e-6)

    def test_cenarios_exercitam_os_ramos_criticos(self):
        """Garante que o golden cobre supressão por intervalo, retração e resolução de sobreposição."""
        L = GOLDEN["limbs"]
        # 2 picos a 0,17 s: ficam os dois com o intervalo mínimo de 0,15 s (com 0,2 s fundiriam)
        self.assertEqual(len(L["closepunches"]["orthodox"]["strikes"]), 2)
        self.assertGreaterEqual(L["backwards"]["orthodox"]["meta"]["discardedRetractions"], 1)
        self.assertEqual([st["group"] for st in L["kickhand"]["orthodox"]["strikes"]], ["foot"])  # mão a ~54% do chute cai (< 70%)
        self.assertEqual(L["backshort"]["orthodox"]["strikes"], [])  # recuo de ~0,2 m é retração
        # joelho x tornozelo do mesmo lado: ganha o de pico maior (joelhada no 1º cenário, chute no 2º)
        self.assertEqual([st["group"] for st in L["knee"]["orthodox"]["strikes"]], ["knee"])
        self.assertEqual([st["group"] for st in L["kick"]["orthodox"]["strikes"]], ["foot"])


class FightEquivalence(unittest.TestCase):
    OPTS = {
        "default": {},
        "nodrop": dict(dropout=False, pan=0, zoom_gain=0),
        "seed5_60fps": dict(seed=5, fps=60, dur=16),
    }

    def test_rastreamento_golpes_potencia_e_proximidade(self):
        for name, opts in self.OPTS.items():
            with self.subTest(name):
                g = GOLDEN["fight"][name]
                series, truth = make_fight(**opts)
                eq(checksum(series), g["checksum"], "checksum")
                tracks, warnings = track_fighters(series)
                self.assertTrue(all(t.label == t.id for t in tracks))
                eq([{k: v for k, v in t.to_dict(include_indices=True).items() if k != "label"} for t in tracks],
                   g["tracks"], "tracks")
                eq(warnings, g["warnings"], "warnings")

                purity = []
                for tr in tracks:
                    c = {"A": 0, "B": 0}
                    for i, k in enumerate(tr.pose_idx):
                        if k >= 0:
                            c[truth[i][k]] += 1
                    purity.append(c)
                ath = tracks[next(i for i, c in enumerate(purity) if c["A"] > c["B"])]
                opp = next(t for t in tracks if t is not ath)
                self.assertEqual(ath.id, g["athleteTrackId"])
                sa, so = track_to_series(series, ath), track_to_series(series, opp)
                fa, fo = facing_from_opponent(sa, so), facing_from_opponent(so, sa)
                eq(fa, g["facingA"], "facingA")
                eq(fo, g["facingO"], "facingO")

                thr = {"hand": 2.2, "foot": 2.8, "knee": 2.0}
                det_a = detect_strikes(sa, body_frame={"heightM": 1.8}, facing_by_frame=fa, thresholds=thr)
                det_o = detect_strikes(so, body_frame={"heightM": 1.75}, stance="unknown", facing_by_frame=fo,
                                       fighter="opponent", thresholds=thr)
                eq(det_a, g["detA"], "detA", rtol=1e-7, atol=1e-6)
                eq(det_o, g["detO"], "detO", rtol=1e-7, atol=1e-6)

                ps = add_power_metrics(det_a["strikes"], {"massKg": 75, "sex": "male"})
                eq(ps, g["withPower"], "withPower", rtol=1e-7, atol=1e-6)
                eq(annotate_target_proximity(ps, sa, so), g["withProximity"], "withProximity", rtol=1e-7, atol=1e-6)
                eq(annotate_target_proximity(det_o["strikes"], so, sa), g["oppProximity"], "oppProximity", rtol=1e-7, atol=1e-6)

                kin = joint_kinematics(sa, LM.RIGHT_WRIST, body_frame={"heightM": 1.8})
                for field in ("t", "x", "y", "speed"):
                    eq(getattr(kin, field), g["kinRightWristBody"][field], f"kin.{field}", rtol=1e-7, atol=1e-7)
                eq(kin.accel, g["kinRightWristBody"]["accel"], "kin.accel", rtol=1e-6, atol=1e-4)

                prev = best_preview_index(series, tracks)
                self.assertEqual(prev, g["previewIndex"])
                eq(box_at(series, ath, prev), g["boxA"], "boxA")
                eq(box_at(series, opp, prev), g["boxO"], "boxO")
                self.assertEqual(estimate_facing(sa), g["estimateFacing"])


class CalibrationEquivalence(unittest.TestCase):
    def test_todos_os_metodos(self):
        g = GOLDEN["calibration"]
        series, truth = make_fight(pan=0, zoom_gain=0, dropout=False)
        tracks, _ = track_fighters(series)
        tr = next(t for t in tracks if all(k < 0 or truth[i][k] == "A" for i, k in enumerate(t.pose_idx)))
        s = track_to_series(series, tr)
        ref250 = {"p1": {"x": 0, "y": 900}, "p2": {"x": 250, "y": 900}, "lengthM": 1}
        ref320 = {"p1": {"x": 0, "y": 900}, "p2": {"x": 320, "y": 900}, "lengthM": 1}
        eq(calibrate_from_reference({"x": 100, "y": 900}, {"x": 600, "y": 900}, 1).to_dict(), g["reference"], "reference")
        eq(calibrate_from_reference({"x": 0, "y": 0}, {"x": 60, "y": 0}, 0.5).to_dict(), g["referenceSmall"], "referenceSmall")
        eq(err(lambda: calibrate_from_reference({"x": 0, "y": 0}, {"x": 5, "y": 0}, 1)), g["referenceTooClose"], "tooClose")
        eq(calibrate_from_height(s, 1.8).to_dict(), g["height"], "height")
        eq(calibrate_from_height(s, 1.8, ratio=0.88).to_dict(), g["heightRatio"], "heightRatio")
        eq(err(lambda: calibrate_from_height(s, 3)), g["heightInvalid"], "heightInvalid")
        from dataclasses import replace
        eq(err(lambda: calibrate_from_height(replace(s, frames=[None] * len(s.frames)), 1.8)), g["heightNoFrames"], "noFrames")
        eq(calibrate(s, height_m=1.8, reference=ref250).to_dict(), g["both"], "both")
        eq(calibrate(s, height_m=1.8, reference=ref320).to_dict(), g["bothMismatch"], "bothMismatch")
        eq(height_ratio_from_reference(s, 1.8, ref250), g["ratioFromRef"], "ratioFromRef")


class PowerEquivalence(unittest.TestCase):
    def test_potencia_resumo_e_modelos_de_impacto(self):
        g = GOLDEN["power"]
        m, f = {"massKg": 75, "sex": "male"}, {"massKg": 60, "sex": "female"}
        eq({"hand": effective_mass("hand", m), "foot": effective_mass("foot", m), "knee": effective_mass("knee", m),
            "femaleKnee": effective_mass("knee", f)}, g["effectiveMass"], "effectiveMass")
        eq(compute_power_metrics({"group": "foot", "peakSpeed": 11.2, "peakAccel": 640, "timeToPeakMs": 85}, m), g["metrics"], "metrics")
        eq(compute_power_metrics({"group": "hand", "peakSpeed": 7, "peakAccel": 300, "timeToPeakMs": 0}, f), g["metricsF"], "metricsF")
        eq(summarize_by_type(g["summarizeInput"]), g["summarize"], "summarize")
        models = fit_impact_models(g["samples"])
        eq(models, g["models"], "models", rtol=1e-9)
        eq(predict_impact_force(models, {"type": "jab", "power": {"momentum": 20}}), g["predictInside"], "inside")
        eq(predict_impact_force(models, {"type": "jab", "power": {"momentum": 200}}), g["predictOutside"], "outside")
        eq(predict_impact_force(models, {"type": "teep (chute frontal)", "power": {"momentum": 20}}), g["predictGlobal"], "global")
        eq(fit_impact_models(g["samples"][:3]), g["fewSamples"], "fewSamples")
        eq([kick_height_label({"group": "foot", "heightRelHipM": h}) for h in (-0.3, 0, 0.25, 0.4)], g["kickLabels"], "labels")


if __name__ == "__main__":
    unittest.main()
