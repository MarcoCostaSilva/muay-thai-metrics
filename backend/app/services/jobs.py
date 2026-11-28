"""Gerenciador de tarefas em segundo plano (extração de poses é lenta: minutos)."""

from __future__ import annotations

import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Optional

from mtm_core.pose_extractor import AnalysisCancelled

from .store import NotFoundError


class JobManager:
    """Executa ``fn(progress, cancel_event) -> dict`` num pool de threads e acompanha o estado."""

    def __init__(self, max_workers: int = 2, ttl_s: int = 3600, clock: Callable[[], float] = time.monotonic):
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="mtm-job")
        self._ttl = ttl_s
        self._clock = clock
        self._jobs: dict = {}
        self._lock = threading.Lock()

    def submit(self, fn: Callable[[Callable[[float, Optional[str]], None], threading.Event], dict], owner: Optional[str] = None) -> str:
        jid = uuid.uuid4().hex
        job = {
            "id": jid, "owner": owner, "status": "queued", "progress": 0.0, "stage": "Na fila",
            "result": None, "error": None, "cancel": threading.Event(), "finished": None,
        }
        with self._lock:
            self._purge()
            self._jobs[jid] = job

        def progress(p: float, stage: Optional[str] = None) -> None:
            job["progress"] = max(job["progress"], min(1.0, float(p)))
            if stage:
                job["stage"] = stage

        def run() -> None:
            if job["cancel"].is_set():
                job.update(status="cancelled", stage="Cancelado", finished=self._clock())
                return
            job.update(status="running", stage="Analisando o vídeo")
            try:
                job["result"] = fn(progress, job["cancel"])
                job.update(status="done", progress=1.0, stage="Concluído")
            except AnalysisCancelled:
                job.update(status="cancelled", stage="Cancelado")
            except ValueError as e:  # erro do usuário/vídeo, com mensagem própria
                job.update(status="error", error={"message": str(e), "kind": "invalid"}, stage="Erro")
            except Exception as e:  # noqa: BLE001
                job.update(status="error", error={"message": f"Falha inesperada: {e}", "kind": "internal"}, stage="Erro")
            finally:
                job["finished"] = self._clock()

        self._pool.submit(run)
        return jid

    def _purge(self) -> None:
        now = self._clock()
        for k in [k for k, j in self._jobs.items() if j["finished"] is not None and now - j["finished"] > self._ttl]:
            del self._jobs[k]

    def _get(self, jid: str, owner: Optional[str]) -> dict:
        job = self._jobs.get(jid)
        if job is None or (job["owner"] is not None and owner is not None and job["owner"] != owner):
            raise NotFoundError("Tarefa não encontrada.")
        return job

    def status(self, jid: str, owner: Optional[str] = None) -> dict:
        with self._lock:
            job = self._get(jid, owner)
        out = {k: job[k] for k in ("id", "status", "progress", "stage")}
        if job["status"] == "done":
            out["result"] = job["result"]
        if job["status"] == "error":
            out["error"] = job["error"]
        return out

    def cancel(self, jid: str, owner: Optional[str] = None) -> dict:
        with self._lock:
            job = self._get(jid, owner)
        job["cancel"].set()
        return self.status(jid, owner)

    def shutdown(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)
