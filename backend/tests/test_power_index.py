"""Porte de powerIndex.test.js + verificação cruzada da regressão com SciPy e scikit-learn."""

import math
import unittest

import numpy as np
from scipy.stats import linregress
from sklearn.linear_model import LinearRegression
from sklearn.metrics import r2_score

from mtm_core.power_index import (
    compute_power_metrics, effective_mass, fit_impact_models, predict_impact_force, summarize_by_type,
)

ATLETA = {"massKg": 75, "sex": "male"}


def golpe(type_, v, **extra):
    return {"type": type_, "peakSpeed": v, "flags": [], "power": {"momentum": v * 2, "kineticEnergyJ": v * 10}, **extra}


class PowerTests(unittest.TestCase):
    def test_massa_efetiva(self):
        self.assertAlmostEqual(effective_mass("hand", ATLETA), 2.24, delta=0.02)
        self.assertAlmostEqual(effective_mass("foot", ATLETA), 7.87, delta=0.02)
        self.assertAlmostEqual(effective_mass("knee", ATLETA), 13.61, delta=0.02)

    def test_momentum_e_energia(self):
        p = compute_power_metrics({"group": "hand", "peakSpeed": 8, "peakAccel": 300, "timeToPeakMs": 60}, ATLETA)
        self.assertAlmostEqual(p["momentum"], p["effectiveMassKg"] * 8, places=9)
        self.assertAlmostEqual(p["kineticEnergyJ"], 0.5 * p["effectiveMassKg"] * 64, places=9)
        self.assertAlmostEqual(p["meanPowerW"], p["kineticEnergyJ"] / 0.06, places=9)
        self.assertAlmostEqual(p["accelForceN"], p["effectiveMassKg"] * 300, places=9)

    def test_massa_ou_sexo_invalidos(self):
        with self.assertRaises(ValueError):
            effective_mass("hand", {"massKg": 10, "sex": "male"})
        with self.assertRaises(ValueError):
            effective_mass("hand", {"massKg": 70, "sex": "x"})

    def test_resumo_ignora_falsos_positivos_flags_e_usa_tipo_corrigido(self):
        r = summarize_by_type([
            golpe("jab", 6), golpe("jab", 8), golpe("jab", 20, falsePositive=True),
            golpe("jab", 9, flags=["baixa_visibilidade"]),
            golpe("direto (cross)", 7, manualType="jab"),
        ])
        self.assertEqual(r["jab"]["count"], 3)
        self.assertAlmostEqual(r["jab"]["meanPeakSpeed"], 7, places=9)
        self.assertNotIn("direto (cross)", r)
        self.assertEqual(summarize_by_type([golpe("jab", 9, flags=["x"])], include_flagged=True)["jab"]["count"], 1)

    def test_resumo_sem_potencia_da_nan(self):
        r = summarize_by_type([{"type": "soco reto", "peakSpeed": 4, "flags": []}])
        self.assertTrue(math.isnan(r["soco reto"]["meanMomentum"]))

    def _amostras(self):
        s = [7]

        def r():
            s[0] = (s[0] * 16807) % 2147483647
            return s[0] / 2147483647

        out = []
        for i in range(40):
            p = 8 + r() * 30
            out.append({"type": "jab" if i % 2 else "chute circular", "momentum": p,
                        "forceN": 250 * p ** 1.15 * math.exp(0.1 * (r() - 0.5))})
        return out

    def test_calibracao_de_forca_recupera_lei_e_avisa_extrapolacao(self):
        am = self._amostras()
        m = fit_impact_models(am)
        self.assertLess(abs(m["global"]["b"] - 1.15), 0.1)
        self.assertGreater(m["global"]["r2"], 0.9)
        dentro = predict_impact_force(m, {"type": "jab", "power": {"momentum": 20}})
        self.assertLess(abs(dentro["forceN"] / (250 * 20 ** 1.15) - 1), 0.15)
        self.assertTrue(dentro["lowN"] < dentro["forceN"] < dentro["highN"])
        fora = predict_impact_force(m, {"type": "jab", "power": {"momentum": 200}})
        self.assertTrue(any("fora da faixa" in w for w in fora["warnings"]))
        self.assertIsNone(fit_impact_models(am[:3])["global"])

    def test_regressao_coincide_com_scipy_e_sklearn(self):
        am = self._amostras()
        m = fit_impact_models(am)["global"]
        x = np.log([s["momentum"] for s in am])
        y = np.log([s["forceN"] for s in am])
        lr = linregress(x, y)
        self.assertAlmostEqual(m["b"], lr.slope, places=9)
        self.assertAlmostEqual(m["a"], math.exp(lr.intercept), places=6)
        self.assertAlmostEqual(m["r2"], lr.rvalue ** 2, places=9)
        sk = LinearRegression().fit(x.reshape(-1, 1), y)
        self.assertAlmostEqual(m["b"], sk.coef_[0], places=9)
        self.assertAlmostEqual(m["r2"], r2_score(y, sk.predict(x.reshape(-1, 1))), places=9)


if __name__ == "__main__":
    unittest.main()
