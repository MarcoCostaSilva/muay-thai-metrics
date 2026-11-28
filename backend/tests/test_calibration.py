"""Porte de calibration.test.js."""

import unittest
from dataclasses import replace

from mtm_core.calibration import calibrate, calibrate_from_height, calibrate_from_reference
from mtm_core.tracker import track_fighters, track_to_series

from .helpers import make_fight


def athlete_series_fixed():
    series, truth = make_fight(pan=0, zoom_gain=0, dropout=False)  # escala conhecida: 250 px/m
    tracks, _ = track_fighters(series)
    tr = next(t for t in tracks if all(k < 0 or truth[i][k] == "A" for i, k in enumerate(t.pose_idx)))
    return track_to_series(series, tr)


class CalibrationTests(unittest.TestCase):
    def test_fita_de_referencia(self):
        c = calibrate_from_reference({"x": 100, "y": 900}, {"x": 600, "y": 900}, 1)
        self.assertAlmostEqual(c.meters_per_pixel, 0.002, places=12)
        self.assertEqual(c.method, "reference")

    def test_pontos_muito_proximos_sao_recusados(self):
        with self.assertRaises(ValueError):
            calibrate_from_reference({"x": 0, "y": 0}, {"x": 5, "y": 0}, 1)
        with self.assertRaises(ValueError):
            calibrate_from_reference({"x": 0, "y": 0}, {"x": 500, "y": 0}, 0)

    def test_altura_escala_dentro_de_5pct(self):
        c = calibrate_from_height(athlete_series_fixed(), 1.8)
        self.assertEqual(c.method, "height")
        self.assertLess(abs(c.meters_per_pixel - 1 / 250) / (1 / 250), 0.05)

    def test_altura_invalida(self):
        with self.assertRaises(ValueError):
            calibrate_from_height(athlete_series_fixed(), 3.0)

    def test_sem_corpo_inteiro_da_erro_claro(self):
        s = athlete_series_fixed()
        quebrado = replace(s, frames=[None] * len(s.frames))
        with self.assertRaisesRegex(ValueError, "detectado"):
            calibrate_from_height(quebrado, 1.8)

    def test_fita_vence_a_altura_e_confere_coerencia(self):
        c = calibrate(
            athlete_series_fixed(), height_m=1.8,
            reference={"p1": {"x": 0, "y": 900}, "p2": {"x": 250, "y": 900}, "lengthM": 1},
        )
        self.assertEqual(c.method, "reference")
        self.assertLess(c.cross_check_diff_pct, 8)

    def test_sem_altura_nem_referencia(self):
        with self.assertRaises(ValueError):
            calibrate(athlete_series_fixed())


if __name__ == "__main__":
    unittest.main()
