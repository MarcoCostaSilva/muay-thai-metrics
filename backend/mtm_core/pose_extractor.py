"""
Extração de poses (MediaPipe Pose Landmarker) de um arquivo de vídeo, com o TIMESTAMP REAL de
cada quadro. Equivalente a ``poseExtractor.js``, agora no servidor.

Dois modos de varredura:

* NATIVO (padrão, ``fps=None``): leitura sequencial; cada quadro do arquivo é analisado com o
  seu PTS. Nada é pulado nem repetido, e o FPS é estimado da mediana dos intervalos reais.
* REAMOSTRADO (``fps`` informado): avança em passos de ``1/fps`` por ``FrameClock`` (como o
  extrator do navegador). Quadros repetidos (seek caiu no quadro já exibido) são descartados.
  Serve para vídeos cujo FPS do arquivo não representa o tempo real (ex.: câmera lenta).

O detector é injetável (qualquer objeto com ``detect_for_video(imagem, timestamp_ms)``), o que
permite testar sem baixar o modelo. ``create_pose_landmarker`` cria o detector real.
"""

from __future__ import annotations

import os
import threading
import urllib.request
from pathlib import Path
from typing import Callable, Optional

import numpy as np

from ._jsmath import js_round
from .frame_clock import FrameClock
from .landmarks import NUM_LANDMARKS
from .series import Frame, Pose, PoseSeries
from .video import CvVideoSource, estimate_frame_rate

# Mesmos modelos do extrator JS ("heavy" é mais preciso; "lite" é mais veloz).
MODEL_URLS = {
    "heavy": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task",
    "full": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    "lite": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
}


class AnalysisCancelled(Exception):
    """A análise foi cancelada pelo usuário."""


def ensure_model(model: str = "heavy", model_dir: Optional[str] = None, model_path: Optional[str] = None) -> str:
    """Devolve o caminho do arquivo ``.task`` do modelo, baixando-o na primeira vez.

    Ordem: ``model_path`` explícito > ``MTM_MODEL_PATH_<MODELO>`` > cache em ``model_dir``
    (padrão ``MTM_MODEL_DIR`` ou ``~/.cache/muaythai-metrics``). Em servidor sem internet,
    coloque o arquivo no diretório de modelos com o nome ``pose_landmarker_<modelo>.task``.
    """
    if model_path:
        return model_path
    if model not in MODEL_URLS:
        raise ValueError(f"Modelo desconhecido: {model} (use heavy, full ou lite)")
    env_path = os.environ.get(f"MTM_MODEL_PATH_{model.upper()}")
    if env_path:
        return env_path
    directory = Path(model_dir or os.environ.get("MTM_MODEL_DIR") or Path.home() / ".cache" / "muaythai-metrics")
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"pose_landmarker_{model}.task"
    if not target.exists():
        tmp = target.with_suffix(".part")
        urllib.request.urlretrieve(MODEL_URLS[model], tmp)  # noqa: S310 - URL fixa e confiável
        tmp.replace(target)
    return str(target)


def create_pose_landmarker(
    model: str = "heavy", num_poses: int = 1, model_path: Optional[str] = None, delegate: Optional[str] = None
):
    """Cria o detector de pose (modo VIDEO). ``num_poses``: 1 = treino; 2 = luta/sparring.

    ``delegate``: "cpu" (padrão) ou "gpu" (ou ``MTM_POSE_DELEGATE``). Diferente do JS, a GPU não
    é tentada por padrão: no Python/Linux a falha do delegate pode derrubar o processo.
    """
    # importação tardia: o resto do núcleo não depende do MediaPipe
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    delegate = (delegate or os.environ.get("MTM_POSE_DELEGATE") or "cpu").lower()
    base = mp_python.BaseOptions(
        model_asset_path=ensure_model(model, model_path=model_path),
        delegate=mp_python.BaseOptions.Delegate.GPU if delegate == "gpu" else mp_python.BaseOptions.Delegate.CPU,
    )
    options = vision.PoseLandmarkerOptions(
        base_options=base,
        running_mode=vision.RunningMode.VIDEO,
        num_poses=num_poses,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    return vision.PoseLandmarker.create_from_options(options)


def _mp_image(frame_bgr: np.ndarray):
    import cv2
    import mediapipe as mp

    rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
    return mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))


def pack_landmarks(points) -> np.ndarray:
    """Converte os landmarks do MediaPipe em matriz (33, 4): ``[x, y, z, visibilidade]``."""
    arr = np.empty((len(points), 4), dtype=float)
    for i, p in enumerate(points):
        vis = getattr(p, "visibility", None)
        arr[i] = (p.x, p.y, p.z, 1.0 if vis is None else vis)
    if arr.shape[0] != NUM_LANDMARKS:
        raise ValueError(f"O detector devolveu {arr.shape[0]} pontos (esperado {NUM_LANDMARKS})")
    return arr


def _frame_from_result(t: float, result, multi: bool) -> Optional[Frame]:
    lms = getattr(result, "pose_landmarks", None)
    if not lms:
        return None
    world = getattr(result, "pose_world_landmarks", None) or []

    def world_of(k):
        return pack_landmarks(world[k]) if k < len(world) else None

    if multi:  # modo luta: todas as pessoas do quadro (use track_fighters depois)
        return Frame(t=t, poses=[Pose(pack_landmarks(lm), world_of(k)) for k, lm in enumerate(lms)])
    return Frame(t=t, landmarks=pack_landmarks(lms[0]), world=world_of(0))


def extract_pose_series(
    video_path: str,
    landmarker,
    *,
    multi: bool = False,
    fps: Optional[float] = None,
    start_time: Optional[float] = None,
    end_time: Optional[float] = None,
    on_progress: Optional[Callable[[float], None]] = None,
    cancel: Optional[threading.Event] = None,
    image_factory: Callable = _mp_image,
    source: Optional[CvVideoSource] = None,
) -> PoseSeries:
    """Percorre o vídeo e extrai os keypoints.

    O timestamp de cada amostra vem do próprio arquivo (PTS), nunca assumido. Quadros sem
    pessoa viram ``None`` em ``frames`` mas mantêm o instante em ``times``.
    """
    src = source or CvVideoSource(video_path)
    try:
        meta = src.meta()
        start = max(0.0, start_time or 0.0)
        end = end_time
        frames: list = []
        times: list = []
        last_ms = -1
        timing = {"mode": "native" if fps is None else "resampled"}

        def detect(t: float, image_bgr) -> None:
            nonlocal last_ms
            ts_ms = js_round(t * 1000)  # o MediaPipe exige timestamps estritamente crescentes (ms)
            if ts_ms <= last_ms:
                ts_ms = last_ms + 1
            last_ms = ts_ms
            result = landmarker.detect_for_video(image_factory(image_bgr), ts_ms)
            frames.append(_frame_from_result(t, result, multi))
            times.append(t)

        total_hint = meta.duration - start if end is None else min(end, meta.duration or end) - start

        if fps is None:
            for i, t, image in src.iter_frames(start, end):
                if cancel is not None and cancel.is_set():
                    raise AnalysisCancelled("Análise cancelada")
                detect(t, image)
                if on_progress and total_hint > 0 and i % 5 == 0:
                    on_progress(min(0.999, (t - start) / total_hint))
            timing.update(src.stats)
        else:
            if not (fps > 0):
                raise ValueError("fps deve ser maior que zero")
            clock = FrameClock(src)
            stop = meta.duration if end is None else min(end, meta.duration)
            step = 1.0 / fps
            total_steps = max(1, int((stop - start) // step)) if stop > start else 1
            for i in range(total_steps):
                if cancel is not None and cancel.is_set():
                    raise AnalysisCancelled("Análise cancelada")
                # +step/2: cai no meio do quadro, evitando que o arredondamento pouse no vizinho
                res = clock.seek(start + i * step + step / 2)
                if res.repeated:
                    continue  # o seek caiu no mesmo quadro: descarta o repetido
                if src.frame is None:
                    continue
                detect(res.time, src.frame)
                if on_progress and i % 5 == 0:
                    on_progress((i + 1) / total_steps)
            timing.update(clock.stats)

        if on_progress:
            on_progress(1.0)

        if not frames:
            raise ValueError("Nenhum quadro pôde ser lido do vídeo")
        measured = estimate_frame_rate(times)
        out_fps = fps if fps is not None else (measured or src.nominal_fps)
        duration = (times[-1] - times[0]) + 1.0 / out_fps if len(times) > 1 else 1.0 / out_fps
        timing["measuredFps"] = measured
        return PoseSeries(
            fps=float(out_fps), width=meta.width, height=meta.height, duration=duration,
            frames=frames, times=times, multi=multi, timing=timing,
        )
    finally:
        if source is None:
            src.close()
