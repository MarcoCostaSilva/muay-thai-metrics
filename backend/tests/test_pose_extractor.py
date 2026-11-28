"""Extrator de poses (detector falso) sobre vídeo H.264 real de taxa variável + pipeline de treino."""

import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from mtm_core.pipeline import ANALYSIS_VERSION, analyze_training
from mtm_core.pose_extractor import AnalysisCancelled, extract_pose_series, pack_landmarks
from mtm_core.series import PoseSeries, detection_rate, frame_time

from .helpers import MPP, extension_for, make_fight

FIXTURE = str(Path(__file__).parent / "fixtures" / "vfr_irregular.mp4")
VFR_TIMES = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2, 0.23, 0.25, 0.3, 0.34, 0.36, 0.41, 0.43, 0.5]


def lm_list(x=0.5):
    return [SimpleNamespace(x=x, y=0.5, z=0.0, visibility=0.9) for _ in range(33)]


class FakeLandmarker:
    """Só enxerga pessoa depois de 0,1 s; devolve 2 pessoas depois de 0,3 s."""

    def __init__(self):
        self.stamps = []

    def detect_for_video(self, image, ts_ms):
        self.stamps.append(ts_ms)
        if ts_ms < 100:
            return SimpleNamespace(pose_landmarks=[], pose_world_landmarks=[])
        n = 2 if ts_ms >= 300 else 1
        return SimpleNamespace(
            pose_landmarks=[lm_list(0.4 + 0.1 * k) for k in range(n)],
            pose_world_landmarks=[lm_list(0.0) for _ in range(n)],
        )


def extract(**kw):
    lm = FakeLandmarker()
    s = extract_pose_series(FIXTURE, lm, image_factory=lambda f: f, **kw)
    return s, lm


class ExtractorTests(unittest.TestCase):
    def test_tempos_reais_do_arquivo_e_quadros_sem_pessoa_mantem_o_instante(self):
        s, lm = extract()
        self.assertEqual([round(t, 3) for t in s.times], VFR_TIMES)
        self.assertEqual(len(s.frames), 16)
        self.assertEqual(sum(f is None for f in s.frames), 4)  # 0, .02, .05, .07 s sem pessoa
        self.assertAlmostEqual(frame_time(s, 1), 0.02, places=3)  # o instante do quadro nulo continua conhecido
        self.assertEqual(lm.stamps, sorted(set(lm.stamps)))  # timestamps estritamente crescentes
        self.assertEqual(s.timing["mode"], "native")
        self.assertEqual(s.timing["approximate"], 0)
        self.assertAlmostEqual(s.fps, 1 / 0.03, delta=1.0)
        self.assertEqual((s.width, s.height), (160, 90))
        self.assertAlmostEqual(detection_rate(s), 12 / 16)

    def test_modo_multi_devolve_todas_as_pessoas(self):
        s, _ = extract(multi=True)
        self.assertTrue(s.multi)
        counts = [len(f.poses) for f in s.frames if f is not None]
        self.assertEqual(max(counts), 2)
        self.assertEqual(s.frames[-1].poses[0].world.shape, (33, 4))

    def test_janela_start_end(self):
        s, _ = extract(start_time=0.1, end_time=0.3)
        self.assertEqual([round(t, 3) for t in s.times], [0.11, 0.14, 0.16, 0.2, 0.23, 0.25])

    def test_modo_reamostrado_descarta_quadros_repetidos(self):
        s, _ = extract(fps=100)  # mais denso que o vídeo: muitos seeks caem no mesmo quadro
        self.assertEqual(s.timing["mode"], "resampled")
        self.assertGreater(s.timing["repeated"], 0)
        ts = [round(t, 3) for t in s.times]
        self.assertEqual(len(ts), len(set(ts)), "nenhum quadro deve ser analisado duas vezes")
        self.assertTrue(set(ts) <= set(round(t, 3) for t in VFR_TIMES))

    def test_progresso_e_cancelamento(self):
        marks = []
        extract(on_progress=marks.append)
        self.assertEqual(marks[-1], 1.0)
        self.assertEqual(marks, sorted(marks))
        ev = threading.Event()
        ev.set()
        with self.assertRaises(AnalysisCancelled):
            extract(cancel=ev)

    def test_pack_landmarks_valida_quantidade(self):
        self.assertEqual(pack_landmarks(lm_list()).shape, (33, 4))
        with self.assertRaises(ValueError):
            pack_landmarks(lm_list()[:10])


class TrainingPipelineTests(unittest.TestCase):
    def test_treino_completo_com_json_ida_e_volta(self):
        from mtm_core.serialization import sanitize
        from mtm_core.tracker import track_fighters, track_to_series

        series, truth = make_fight(pan=0, zoom_gain=0, dropout=False)
        tr = next(t for t in track_fighters(series)[0] if all(k < 0 or truth[i][k] == "A" for i, k in enumerate(t.pose_idx)))
        s = track_to_series(series, tr)
        # série reidratada do JSON (é o que a API guarda/recebe)
        s = PoseSeries.from_dict(sanitize(s.to_dict()))
        athlete = {"massKg": 75, "heightM": 1.8, "sex": "male", "stance": "orthodox"}
        r = analyze_training(s, athlete)
        self.assertEqual(r["analysisVersion"], ANALYSIS_VERSION)
        self.assertEqual(r["calibration"]["method"], "height")
        self.assertEqual(len(r["strikes"]), 5)
        self.assertTrue(all(st["power"]["momentum"] > 0 and st["manualType"] is None for st in r["strikes"]))
        sanitize(r)  # serializável (sem NaN)


if __name__ == "__main__":
    unittest.main()
