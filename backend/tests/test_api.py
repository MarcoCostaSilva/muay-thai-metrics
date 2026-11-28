"""Testes da API HTTP (FastAPI TestClient). São ignorados quando o FastAPI não está instalado."""

import json
import time
import unittest
from pathlib import Path

try:
    from fastapi.testclient import TestClient
except Exception:  # noqa: BLE001
    TestClient = None

from .test_pose_extractor import FIXTURE, FakeLandmarker

ATHLETE = {"massKg": 75, "heightM": 1.8, "sex": "male", "stance": "orthodox"}


@unittest.skipIf(TestClient is None, "FastAPI/httpx não instalados: instale backend/requirements-dev.txt")
class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from app.config import Settings
        from app.main import create_app
        from app.services.analysis import AnalysisService
        from app.services.store import SeriesStore

        cls.settings = Settings(auth_required=False)
        store = SeriesStore()
        svc = AnalysisService(store, landmarker_factory=lambda model, n: FakeLandmarker())
        cls.client = TestClient(create_app(cls.settings, service=svc))
        cls.p = "/api/v1"

    def _extract(self, mode="training"):
        with open(FIXTURE, "rb") as f:
            r = self.client.post(f"{self.p}/jobs/extract", files={"video": ("clip.mp4", f, "video/mp4")},
                                 data={"options": json.dumps({"mode": mode})})
        self.assertEqual(r.status_code, 202, r.text)
        jid = r.json()["jobId"]
        for _ in range(200):
            st = self.client.get(f"{self.p}/jobs/{jid}").json()
            if st["status"] in ("done", "error", "cancelled"):
                return st
            time.sleep(0.05)
        self.fail("tarefa não terminou")

    def test_health_e_meta(self):
        self.assertEqual(self.client.get(f"{self.p}/health").json()["status"], "ok")
        self.assertIn("anthropometry", self.client.get(f"{self.p}/meta").json())

    def test_fluxo_extracao_e_consulta_de_serie(self):
        st = self._extract()
        self.assertEqual(st["status"], "done", st)
        sid = st["result"]["seriesId"]
        info = self.client.get(f"{self.p}/series/{sid}").json()
        self.assertEqual(info["series"]["frameCount"], 16)
        self.assertEqual(self.client.delete(f"{self.p}/series/{sid}").status_code, 204)
        self.assertEqual(self.client.get(f"{self.p}/series/{sid}").status_code, 404)

    def test_validacao_de_entrada(self):
        r = self.client.post(f"{self.p}/series/qualquer/training", json={"athlete": {**ATHLETE, "massKg": 5}})
        self.assertEqual(r.status_code, 422)
        self.assertEqual(self.client.post(f"{self.p}/series/inexistente/training", json={"athlete": ATHLETE}).status_code, 404)
        bad = self.client.post(f"{self.p}/jobs/extract", files={"video": ("a.mp4", b"x", "video/mp4")}, data={"options": "{nao json"})
        self.assertEqual(bad.status_code, 422)

    def test_potencia_e_csv(self):
        strikes = [{"id": 1, "type": "jab", "group": "hand", "peakSpeed": 8, "peakAccel": 300, "timeToPeakMs": 60, "flags": []}]
        r = self.client.post(f"{self.p}/power/metrics", json={"athlete": {"massKg": 75, "sex": "male"}, "strikes": strikes})
        self.assertEqual(r.status_code, 200)
        self.assertGreater(r.json()["strikes"][0]["power"]["momentum"], 0)
        csv = self.client.post(f"{self.p}/power/export/strikes.csv", json={"strikes": r.json()["strikes"]})
        self.assertTrue(csv.text.startswith("id,"))

    def test_cors_do_frontend(self):
        r = self.client.options(f"{self.p}/health", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
        self.assertEqual(r.headers.get("access-control-allow-origin"), "http://localhost:5173")


@unittest.skipIf(TestClient is None, "FastAPI/httpx não instalados")
class AuthApiTests(unittest.TestCase):
    def test_exige_token_quando_ligado(self):
        import jwt

        from app.config import Settings
        from app.main import create_app

        secret = "segredo-de-teste-com-32-bytes-ou-mais!!"
        client = TestClient(create_app(Settings(auth_required=True, supabase_jwt_secret=secret)))
        self.assertEqual(client.post("/api/v1/calibration/reference", json={"p1": {"x": 0, "y": 0}, "p2": {"x": 500, "y": 0}, "lengthM": 1}).status_code, 401)
        tk = jwt.encode({"sub": "u", "aud": "authenticated", "exp": int(time.time()) + 60}, secret, algorithm="HS256")
        ok = client.post("/api/v1/calibration/reference", json={"p1": {"x": 0, "y": 0}, "p2": {"x": 500, "y": 0}, "lengthM": 1},
                         headers={"Authorization": f"Bearer {tk}"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(client.get("/api/v1/health").status_code, 200)  # saúde é pública


if __name__ == "__main__":
    unittest.main()
