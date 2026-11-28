"""
Leitura de vídeo com o TIMESTAMP REAL de cada quadro (OpenCV/FFmpeg).

``CvVideoSource`` implementa o contrato ``FrameSource`` do ``FrameClock`` (acesso por tempo)
e também a leitura sequencial (``iter_frames``), que é o caminho padrão da extração: nada é
pulado nem repetido e cada quadro traz o seu PTS, o que mantém a velocidade correta em vídeo
de taxa variável. O tempo nunca é assumido como ``i / fps``, exceto quando o contêiner não
informa timestamps (contado em ``stats["approximate"]``).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterator, Optional

import cv2

from ._jsmath import upper_median


@dataclass
class VideoMeta:
    width: int
    height: int
    nominal_fps: float
    frame_count: int
    duration: float


def estimate_frame_rate(times: list, min_deltas: int = 3) -> Optional[float]:
    """FPS real a partir dos timestamps: 1 / mediana dos intervalos (robusta a quadros perdidos).

    Devolve ``None`` com menos de ``min_deltas`` intervalos válidos.
    """
    deltas = [b - a for a, b in zip(times, times[1:]) if b - a > 0]
    if len(deltas) < min_deltas:
        return None
    return 1 / upper_median(deltas)


class CvVideoSource:
    """Fonte de vídeo baseada em ``cv2.VideoCapture``."""

    hidden = False  # leitura de arquivo: nunca fica "em segundo plano"

    def __init__(self, path: str, capture=None):
        self.cap = capture if capture is not None else cv2.VideoCapture(path)
        if not self.cap.isOpened():
            raise ValueError("Falha ao carregar o vídeo (formato não suportado ou arquivo corrompido)")
        fps = float(self.cap.get(cv2.CAP_PROP_FPS) or 0.0)
        count = int(self.cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        self.nominal_fps = fps if fps > 1e-3 and math.isfinite(fps) else 30.0
        self.frame_count = max(count, 0)
        self.supports_frame_time = True
        self.current_time = 0.0
        self.frame = None
        self._last_ts: Optional[float] = None
        self.stats = {"exact": 0, "approximate": 0}
        self._width = 0
        self._height = 0

    # ----------------------------- metadados -----------------------------

    def meta(self) -> VideoMeta:
        """Metadados; largura e altura vêm do quadro decodificado (já com a rotação aplicada)."""
        if not self._width:
            pos = self.cap.get(cv2.CAP_PROP_POS_FRAMES)
            ok, frame = self.cap.read()
            if ok:
                self._height, self._width = frame.shape[:2]
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, pos)
        duration = self.frame_count / self.nominal_fps if self.frame_count else 0.0
        return VideoMeta(self._width, self._height, self.nominal_fps, self.frame_count, duration)

    # ----------------------------- contrato FrameSource -----------------------------

    def seek_to(self, t: float) -> Optional[float]:
        """Posiciona em ``t`` e devolve o PTS do quadro novo, ou ``None`` se for o mesmo quadro."""
        self.current_time = t
        self.cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
        ok, frame = self.cap.read()
        if not ok:
            return None
        ts = self.cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if not math.isfinite(ts) or (ts == 0.0 and t > 0.5):
            self.supports_frame_time = False  # o contêiner não informa timestamp
            self.frame = frame
            return None
        if self._last_ts is not None and abs(ts - self._last_ts) < 1e-9:
            return None  # mesmo quadro já exibido
        self._last_ts = ts
        self.frame = frame
        return ts

    # ----------------------------- leitura sequencial -----------------------------

    def iter_frames(self, start: float = 0.0, end: Optional[float] = None) -> Iterator[tuple]:
        """Gera ``(índice, tempo_s, quadro_BGR)`` na ordem do arquivo, entre ``start`` e ``end``.

        O tempo vem do PTS do quadro. Se o contêiner não informar timestamps válidos
        (ausentes ou não crescentes), usa o anterior + 1/fps nominal e conta como "aproximado".
        """
        if start > 0:
            self.cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000.0)
        prev: Optional[float] = None
        index = 0
        while True:
            ok, frame = self.cap.read()
            if not ok:
                return
            ts = self.cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
            if not math.isfinite(ts):
                valid = False
            elif prev is None:
                valid = True  # primeiro quadro lido: qualquer timestamp finito vale
            else:
                valid = ts > prev  # timestamps precisam crescer
            if valid:
                self.stats["exact"] += 1
            else:
                ts = (prev + 1.0 / self.nominal_fps) if prev is not None else start
                self.stats["approximate"] += 1
            prev = ts
            if not self._width:
                self._height, self._width = frame.shape[:2]
            if end is not None and ts >= end:
                return
            if ts + 1e-9 < start:
                continue
            yield index, ts, frame
            index += 1

    def close(self) -> None:
        self.cap.release()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
