"""Serviços da API (armazenamento, jobs e casos de uso), sem depender do FastAPI."""

import json
import shutil
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace

from app.services.analysis import AnalysisService
from app.services.jobs import JobManager
from app.services.store import NotFoundError, SeriesStore
from mtm_core.tracker import track_fighters, track_to_series

from .helpers import make_fight
from .test_pose_extractor import FIXTURE, FakeLandmarker

ATHLETE = {"massKg": 75, "heightM": 1.8, "sex": "male", "stance": "orthodox"}


def wait(jobs, jid, timeout=10):
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = jobs.status(jid)
        if st["status"] in ("done", "error", "cancelled"):
            return st
        time.sleep(0.02)
    raise AssertionError("tarefa não terminou")


class StoreTests(unittest.TestCase):
    def test_ttl_lru_e_dono(self):
        now = [0.0]
        st = SeriesStore(ttl_s=10, max_items=2, clock=lambda: now[0])
        a = st.put("u1", x=1)
        self.assertEqual(st.get(a, "u1"), {"x": 1})
        with self.assertRaises(NotFoundError):
            st.get(a, "outro-usuario")
        b, c = st.put("u1", x=2), st.put("u1", x=3)
        with self.assertRaises(NotFoundError):  # `a` saiu pelo limite
            st.get(a, "u1")
        now[0] = 100
        with self.assertRaises(NotFoundError):
            st.get(b, "u1")
        self.assertEqual(len(st), 0)
        del c


class JobTests(unittest.TestCase):
    def setUp(self):
        self.jobs = JobManager(max_workers=1)

    def tearDown(self):
        self.jobs.shutdown()

    def test_sucesso_erro_de_usuario_e_erro_interno(self):
        ok = wait(self.jobs, self.jobs.submit(lambda p, c: (p(0.5, "meio"), {"a": 1})[1]))
        self.assertEqual((ok["status"], ok["result"], ok["progress"]), ("done", {"a": 1}, 1.0))

        def bad(p, c):
            raise ValueError("vídeo ruim")

        e = wait(self.jobs, self.jobs.submit(bad))
        self.assertEqual((e["status"], e["error"]["kind"], e["error"]["message"]), ("error", "invalid", "vídeo ruim"))

        def boom(p, c):
            raise RuntimeError("x")

        self.assertEqual(wait(self.jobs, self.jobs.submit(boom))["error"]["kind"], "internal")

    def test_cancelamento(self):
        def slow(p, cancel):
            from mtm_core.pose_extractor import AnalysisCancelled
            for _ in range(500):
                if cancel.is_set():
                    raise AnalysisCancelled()
                time.sleep(0.01)
            return {}

        jid = self.jobs.submit(slow)
        time.sleep(0.05)
        self.jobs.cancel(jid)
        self.assertEqual(wait(self.jobs, jid)["status"], "cancelled")

    def test_dono(self):
        jid = self.jobs.submit(lambda p, c: {}, owner="u1")
        with self.assertRaises(NotFoundError):
            self.jobs.status(jid, owner="u2")


class AnalysisServiceTests(unittest.TestCase):
    def setUp(self):
        self.store = SeriesStore()
        self.svc = AnalysisService(self.store, landmarker_factory=lambda model, n: FakeLandmarker())
        self.jobs = JobManager(max_workers=1)
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        self.jobs.shutdown()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_extracao_via_job_guarda_serie_e_apaga_o_video(self):
        video = str(Path(self.tmp) / "v.mp4")
        shutil.copy(FIXTURE, video)
        fn = self.svc.make_extraction_job(video, {"mode": "training"}, "u1")
        st = wait(self.jobs, self.jobs.submit(fn, "u1"))
        self.assertEqual(st["status"], "done", st)
        r = st["result"]
        json.dumps(r)  # serializável
        self.assertEqual(r["series"]["frameCount"], 16)
        self.assertFalse(Path(video).exists(), "o vídeo não pode ficar no servidor")
        info = self.svc.series_info(r["seriesId"], "u1")
        self.assertEqual(info["mode"], "training")

    def test_extracao_luta_devolve_trilhas_e_caixas(self):
        video = str(Path(self.tmp) / "v.mp4")
        shutil.copy(FIXTURE, video)
        st = wait(self.jobs, self.jobs.submit(self.svc.make_extraction_job(video, {"mode": "fight"}, None)))
        # o detector falso só devolve 2 pessoas após 0,3 s: há trilhas, mas pode haver só uma
        self.assertEqual(st["status"], "done", st)
        self.assertIn("tracks", st["result"])
        self.assertIn("previewTime", st["result"])

    def test_video_invalido_vira_erro_claro_e_nao_deixa_arquivo(self):
        video = str(Path(self.tmp) / "ruim.mp4")
        Path(video).write_bytes(b"isto nao e video")
        st = wait(self.jobs, self.jobs.submit(self.svc.make_extraction_job(video, {"mode": "training"}, None)))
        self.assertEqual(st["status"], "error")
        self.assertEqual(st["error"]["kind"], "invalid")
        self.assertFalse(Path(video).exists())

    def _fixed_athlete_series(self):
        series, truth = make_fight(pan=0, zoom_gain=0, dropout=False)
        tr = next(t for t in track_fighters(series)[0] if all(k < 0 or truth[i][k] == "A" for i, k in enumerate(t.pose_idx)))
        return track_to_series(series, tr)

    def test_treino_calibracao_e_cinematica_sobre_serie_guardada(self):
        sid = self.store.put(None, series=self._fixed_athlete_series(), mode="training")
        r = self.svc.training(sid, {"athlete": ATHLETE}, None)
        json.dumps(r)
        self.assertEqual(len(r["strikes"]), 5)
        cal = self.svc.calibration(sid, {"heightM": 1.8}, None)
        self.assertAlmostEqual(cal["metersPerPixel"], r["calibration"]["metersPerPixel"], places=12)
        k = self.svc.kinematics(sid, {"joint": "left_wrist", "metersPerPixel": cal["metersPerPixel"]}, None)
        self.assertEqual(len(k["speed"]), len(k["t"]))
        with self.assertRaises(ValueError):
            self.svc.fight(sid, {"trackId": "A", "athlete": ATHLETE}, None)
        with self.assertRaises(ValueError):
            self.svc.kinematics(sid, {"joint": "cotovelo"}, None)

    def test_luta_sobre_serie_guardada(self):
        series, _ = make_fight()
        from mtm_core.pipeline import prepare_fight

        prep = prepare_fight(series)
        sid = self.store.put(None, series=series, mode="fight", track_objs=prep["tracks"], track_warnings=prep["warnings"])
        r = self.svc.fight(sid, {"trackId": prep["tracks"][0]["id"] if isinstance(prep["tracks"][0], dict) else prep["tracks"][0].id,
                                 "athlete": ATHLETE, "opponentHeightM": 1.75}, None)
        json.dumps(r)
        self.assertEqual(r["mode"], "fight")
        self.assertTrue(r["strikes"])
        with self.assertRaises(ValueError):
            self.svc.training(sid, {"athlete": ATHLETE}, None)


if __name__ == "__main__":
    unittest.main()
