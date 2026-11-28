"""Porte de kinematics.test.js + verificações independentes com SciPy."""

import math
import unittest

import numpy as np
from scipy.signal import savgol_filter

from mtm_core.kinematics import default_window, joint_kinematics, smooth_derivatives
from mtm_core.landmarks import LM
from mtm_core.series import Frame, PoseSeries

from .helpers import MPP, extension_for, wrist_series


def peak_speed(series):
    k = joint_kinematics(series, LM.LEFT_WRIST, meters_per_pixel=MPP)
    return float(np.nanmax(k.speed))


class KinematicsTests(unittest.TestCase):
    def test_janela_padrao_60ms_entre_5_e_15_sempre_impar(self):
        self.assertEqual(default_window(30), 5)
        self.assertEqual(default_window(60), 5)
        self.assertEqual(default_window(120), 7)
        self.assertEqual(default_window(240), 15)
        for fps in (24, 30, 60, 90, 120, 240, 480):
            self.assertEqual(default_window(fps) % 2, 1)

    def test_janela_de_5_quadros_e_respeitada(self):
        t = np.arange(21) / 30
        v = 3 * t * t  # d/dt = 6x
        _val, d1, _d2 = smooth_derivatives(t, v, 5, 3)
        self.assertLess(abs(d1[10] - 6 * t[10]), 1e-9)
        with self.assertRaises(ValueError):
            smooth_derivatives(t, v, 3, 3)

    def test_pico_recuperado_entre_60_e_240_fps(self):
        for fps in (60, 120, 240):
            d_out = 0.12
            s = wrist_series(fps, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": 0.3}])
            err = (peak_speed(s) / 7.5 - 1) * 100
            self.assertLess(abs(err), 4, f"{fps} fps: erro {err:.1f}%")

    def test_a_30_fps_o_pico_e_subestimado_mas_dentro_do_esperado(self):
        d_out = 0.12
        s = wrist_series(30, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": 0.3}])
        err = (peak_speed(s) / 7.5 - 1) * 100
        self.assertTrue(-10 < err < 0, f"erro {err:.1f}%")

    def test_usa_os_tempos_reais_de_series_times(self):
        times = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2, 0.23, 0.25, 0.3]
        frames = []
        for t in times:
            lm = np.zeros((33, 4)); lm[:, 0] = 0.5; lm[:, 1] = 0.5; lm[:, 3] = 1
            lm[LM.LEFT_WRIST] = [0.5 + (1 * t) / MPP / 1920, 0.5, 0, 1]
            frames.append(Frame(t=t, landmarks=lm))
        s = PoseSeries(fps=30, width=1920, height=1080, duration=0.3, frames=frames, times=times)
        k = joint_kinematics(s, LM.LEFT_WRIST, meters_per_pixel=MPP)
        self.assertLess(abs(k.speed[5] - 1), 0.05)

    def test_times_tem_prioridade_inclusive_em_quadros_sem_pessoa(self):
        times = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2, 0.23, 0.25, 0.3]
        frames = []
        for i, t in enumerate(times):
            lm = np.zeros((33, 4)); lm[:, 0] = 0.5; lm[:, 1] = 0.5; lm[:, 3] = 1
            lm[LM.LEFT_WRIST] = [0.5 + t / MPP / 1920, 0.5, 0, 1]
            frames.append(None if i == 4 else Frame(t=t, landmarks=lm))
        s = PoseSeries(fps=30, width=1920, height=1080, duration=0.3, frames=frames, times=times)
        k = joint_kinematics(s, LM.LEFT_WRIST, meters_per_pixel=MPP)
        self.assertAlmostEqual(k.t[4], 0.11)
        self.assertLess(abs(k.speed[5] - 1), 0.05)  # o buraco (1 quadro) foi interpolado no tempo certo


class CrossValidationTests(unittest.TestCase):
    """O ajuste local próprio deve coincidir com o Savitzky-Golay do SciPy em tempo uniforme."""

    def test_coincide_com_savgol_no_miolo(self):
        fps = 120
        t = np.arange(200) / fps
        rng = np.random.default_rng(3)
        v = np.sin(2 * np.pi * 2.3 * t) + 0.01 * rng.standard_normal(200)
        for window, order in ((5, 3), (7, 3), (15, 3), (9, 2)):
            val, d1, d2 = smooth_derivatives(t, v, window, order)
            h = window // 2
            sl = slice(h, 200 - h)
            ref_val = savgol_filter(v, window, order, deriv=0, delta=1 / fps)
            ref_d1 = savgol_filter(v, window, order, deriv=1, delta=1 / fps)
            ref_d2 = savgol_filter(v, window, order, deriv=2, delta=1 / fps)
            np.testing.assert_allclose(val[sl], ref_val[sl], atol=1e-9)
            np.testing.assert_allclose(d1[sl], ref_d1[sl], atol=1e-7)
            np.testing.assert_allclose(d2[sl], ref_d2[sl], atol=1e-5)

    def test_caminho_vetorizado_igual_ao_escalar_com_tempo_irregular_e_falhas(self):
        rng = np.random.default_rng(7)
        t = np.cumsum(0.008 + 0.004 * rng.random(300))
        v = np.cos(3 * t) + 0.02 * rng.standard_normal(300)
        v[[40, 41, 120]] = np.nan
        a = smooth_derivatives(t, v, 7, 3)
        b = smooth_derivatives(t, v, 7, 3, force_scalar=True)
        for x, y in zip(a, b):
            np.testing.assert_allclose(x, y, rtol=1e-8, atol=1e-8, equal_nan=True)
        self.assertTrue(math.isnan(a[0][40]))  # não inventa dado onde não há


if __name__ == "__main__":
    unittest.main()
