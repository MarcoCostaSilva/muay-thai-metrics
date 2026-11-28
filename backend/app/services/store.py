"""Armazenamento temporário (em memória) das séries de poses extraídas.

A extração é a etapa lenta; guardar a série permite recalcular calibração, golpes e potência
(e escolher o atleta no modo luta) sem reenviar o vídeo. O VÍDEO nunca é guardado: é apagado
assim que a extração termina. Os dados expiram por tempo (TTL) e por quantidade (LRU).
"""

from __future__ import annotations

import threading
import time
import uuid
from collections import OrderedDict
from typing import Any, Callable, Optional


class NotFoundError(KeyError):
    """Recurso inexistente ou expirado."""


class SeriesStore:
    def __init__(self, ttl_s: int = 3600, max_items: int = 8, clock: Callable[[], float] = time.monotonic):
        self.ttl_s = ttl_s
        self.max_items = max_items
        self._clock = clock
        self._items: "OrderedDict[str, dict]" = OrderedDict()
        self._lock = threading.Lock()

    def _purge(self) -> None:
        now = self._clock()
        for k in [k for k, v in self._items.items() if v["expires"] <= now]:
            del self._items[k]
        while len(self._items) > self.max_items:
            self._items.popitem(last=False)

    def put(self, owner: Optional[str], **data: Any) -> str:
        sid = uuid.uuid4().hex
        with self._lock:
            self._items[sid] = {"owner": owner, "expires": self._clock() + self.ttl_s, "data": data}
            self._purge()
        return sid

    def get(self, sid: str, owner: Optional[str] = None) -> dict:
        with self._lock:
            self._purge()
            item = self._items.get(sid)
            if item is None or (item["owner"] is not None and owner is not None and item["owner"] != owner):
                raise NotFoundError("Série não encontrada ou expirada: envie o vídeo novamente.")
            item["expires"] = self._clock() + self.ttl_s  # uso renova a validade
            self._items.move_to_end(sid)
            return item["data"]

    def delete(self, sid: str) -> None:
        with self._lock:
            self._items.pop(sid, None)

    def __len__(self) -> int:
        with self._lock:
            self._purge()
            return len(self._items)
