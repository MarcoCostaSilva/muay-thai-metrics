"""Porte de strikeDetector.test.js."""

import math
import unittest

import numpy as np

from mtm_core.series import Frame, PoseSeries
from mtm_core.strike_detector import detect_strikes, kick_height_label

from .helpers import MPP, extension_for, wrist_series


def detect(series):
    return detect_strikes(series, meters_per_pixel=MPP, facing=1)


class StrikeTests(unittest.TestCase):
    def test_regressao_retorno_mais_rapido_que_a_ida_nao_apaga_o_golpe(self):
        casos, falhas = [], 0
        for fps in (120, 240):
            for d_out in (0.12, 0.2):
                for d_back in (0.08, 0.1, 0.12):
                    if d_back >= d_out:
                        continue
                    s = wrist_series(fps, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": d_back}])
                    r = detect(s)
                    casos.append(f"{fps}fps ida {d_out * 1000}ms volta {d_back * 1000}ms => {len(r['strikes'])}")
                    if len(r["strikes"]) != 1:
                        falhas += 1
        self.assertEqual(falhas, 0, "\n".join(casos))

    def test_detectado_e_o_da_ida_e_retracao_e_contada(self):
        d_out = 0.12
        s = wrist_series(240, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": 0.08}])
        r = detect(s)
        self.assertEqual(len(r["strikes"]), 1)
        self.assertLess(r["strikes"][0]["tPeak"], 0.4 + d_out + 0.02)
        self.assertGreaterEqual(r["meta"]["discardedRetractions"], 1)
        self.assertGreater(r["strikes"][0]["forwardM"], 0.3)

    def test_dois_socos_seguidos(self):
        d_out = 0.12
        L = extension_for(7.5, d_out)
        s = wrist_series(120, [{"t0": 0.3, "L": L, "dOut": d_out, "dBack": 0.12}, {"t0": 0.7, "L": L, "dOut": d_out, "dBack": 0.12}], duration=1.6)
        self.assertEqual(len(detect(s)["strikes"]), 2)

    def test_movimento_lento_de_guarda_nao_e_golpe(self):
        s = wrist_series(120, [{"t0": 0.4, "L": extension_for(1, 0.4), "dOut": 0.4, "dBack": 0.4}])
        self.assertEqual(len(detect(s)["strikes"]), 0)

    def test_retilinidade_da_ida(self):
        d_out = 0.12
        s = wrist_series(240, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": 0.1}])
        e = detect(s)["strikes"][0]
        self.assertGreater(e["straightness"], 0.97)
        self.assertIn(e["type"], ("jab", "direto (cross)"))

    def test_limitacao_documentada_arco_de_90_graus_sai_como_soco_reto(self):
        fps = 240
        frames = []
        for i in range(round(fps * 1.2)):
            t = i / fps
            a = (math.pi / 2) * (0.5 - 0.5 * math.cos(math.pi * min(1, max(0, (t - 0.4) / 0.15))))
            lm = np.zeros((33, 4)); lm[:, 0] = 0.5; lm[:, 1] = 0.5; lm[:, 3] = 1
            lm[15] = [0.4 + (0.5 * math.sin(a)) / MPP / 1920, 0.5 - (0.5 * (1 - math.cos(a))) / MPP / 1080, 0, 1]
            frames.append(Frame(t=t, landmarks=lm))
        r = detect_strikes(PoseSeries(fps=fps, width=1920, height=1080, duration=1.2, frames=frames), meters_per_pixel=MPP, facing=1)
        self.assertEqual(len(r["strikes"]), 1)
        self.assertGreater(r["strikes"][0]["straightness"], 0.8, "a classificação de gancho mudou: atualize a documentação")
        self.assertNotEqual(r["strikes"][0]["type"], "gancho/soco curvo")

    def test_exige_escala(self):
        with self.assertRaises(ValueError):
            detect_strikes(wrist_series(120, []))

    def test_aviso_de_fps_baixo_e_modo_corpo(self):
        r = detect_strikes(wrist_series(30, []), meters_per_pixel=MPP, facing=1)
        self.assertTrue(any("30 fps" in w for w in r["warnings"]))

    def test_rotulo_de_altura_do_chute(self):
        self.assertEqual(kick_height_label({"group": "foot", "heightRelHipM": -0.3}), "baixo")
        self.assertEqual(kick_height_label({"group": "foot", "heightRelHipM": 0.0}), "médio")
        self.assertEqual(kick_height_label({"group": "foot", "heightRelHipM": 0.4}), "alto")
        self.assertIsNone(kick_height_label({"group": "hand", "heightRelHipM": 0.4}))

    def test_classificador_pode_ser_substituido(self):
        d_out = 0.12
        s = wrist_series(240, [{"t0": 0.4, "L": extension_for(7.5, d_out), "dOut": d_out, "dBack": 0.1}])
        r = detect_strikes(s, meters_per_pixel=MPP, facing=1, classifier=lambda e, lead: "custom")
        self.assertEqual(r["strikes"][0]["type"], "custom")


if __name__ == "__main__":
    unittest.main()
