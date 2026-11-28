"""Casos de uso da API: orquestram o núcleo ``mtm_core`` (sem depender de FastAPI)."""

from __future__ import annotations

import os
import threading
from typing import Callable, Optional

from mtm_core.calibration import calibrate
from mtm_core.kinematics import joint_kinematics
from mtm_core.landmarks import LM
from mtm_core.pipeline import (
    ANALYSIS_VERSION, analyze_fight, analyze_training, prepare_fight, series_summary,
)
from mtm_core.pose_extractor import create_pose_landmarker, extract_pose_series
from mtm_core.serialization import sanitize
from mtm_core.series import detection_rate

from .store import NotFoundError, SeriesStore

JOINTS = {
    "nose": LM.NOSE,
    "left_shoulder": LM.LEFT_SHOULDER, "right_shoulder": LM.RIGHT_SHOULDER,
    "left_elbow": LM.LEFT_ELBOW, "right_elbow": LM.RIGHT_ELBOW,
    "left_wrist": LM.LEFT_WRIST, "right_wrist": LM.RIGHT_WRIST,
    "left_hip": LM.LEFT_HIP, "right_hip": LM.RIGHT_HIP,
    "left_knee": LM.LEFT_KNEE, "right_knee": LM.RIGHT_KNEE,
    "left_ankle": LM.LEFT_ANKLE, "right_ankle": LM.RIGHT_ANKLE,
}


class AnalysisService:
    def __init__(self, store: SeriesStore, landmarker_factory: Optional[Callable] = None):
        self.store = store
        self.landmarker_factory = landmarker_factory or (
            lambda model, num_poses: create_pose_landmarker(model=model, num_poses=num_poses)
        )

    # ---------------------------- extração (tarefa longa) ----------------------------

    def make_extraction_job(self, video_path: str, options: dict, owner: Optional[str]):
        """Devolve ``fn(progress, cancel)`` para o ``JobManager``. O vídeo é apagado ao final."""
        mode = options.get("mode", "training")
        multi = mode == "fight"

        def run(progress, cancel: threading.Event) -> dict:
            landmarker = None
            try:
                progress(0.0, "Carregando o modelo de pose")
                landmarker = self.landmarker_factory(options.get("model", "heavy"), 2 if multi else 1)
                progress(0.0, "Extraindo poses")
                series = extract_pose_series(
                    video_path, landmarker, multi=multi, fps=options.get("fps"),
                    start_time=options.get("startTime"), end_time=options.get("endTime"),
                    on_progress=lambda p: progress(p * 0.95, None), cancel=cancel,
                )
                extra: dict = {}
                if multi:
                    progress(0.96, "Separando os lutadores")
                    prep = prepare_fight(series)
                    extra = {
                        "tracks": [t.to_dict() for t in prep["tracks"]],
                        "boxes": prep["boxes"], "previewIndex": prep["previewIndex"],
                        "previewTime": prep["previewTime"], "trackWarnings": prep["warnings"],
                    }
                    sid = self.store.put(owner, series=series, mode=mode, track_objs=prep["tracks"],
                                         track_warnings=prep["warnings"])
                else:
                    sid = self.store.put(owner, series=series, mode=mode)
                return sanitize({
                    "seriesId": sid, "mode": mode, "series": series_summary(series),
                    "detectionRate": detection_rate(series), "analysisVersion": ANALYSIS_VERSION, **extra,
                })
            finally:
                if landmarker is not None and hasattr(landmarker, "close"):
                    landmarker.close()
                try:
                    os.remove(video_path)  # o vídeo não é guardado
                except OSError:
                    pass

        return run

    # ---------------------------- análises rápidas ----------------------------

    def _series(self, sid: str, owner: Optional[str]) -> dict:
        return self.store.get(sid, owner)

    def series_info(self, sid: str, owner: Optional[str]) -> dict:
        d = self._series(sid, owner)
        out = {"seriesId": sid, "mode": d["mode"], "series": series_summary(d["series"]),
               "detectionRate": detection_rate(d["series"])}
        if "track_objs" in d:
            out["tracks"] = [t.to_dict() for t in d["track_objs"]]
        return sanitize(out)

    def training(self, sid: str, params: dict, owner: Optional[str]) -> dict:
        d = self._series(sid, owner)
        if d["mode"] != "training":
            raise ValueError("Esta série foi extraída para o modo luta: use /fight")
        return sanitize(analyze_training(
            d["series"], params["athlete"], reference=params.get("reference"),
            training_type=params.get("trainingType", "bag"), thresholds=params.get("thresholds"),
            window=params.get("window"), order=params.get("order"),
        ))

    def fight(self, sid: str, params: dict, owner: Optional[str]) -> dict:
        d = self._series(sid, owner)
        if d["mode"] != "fight":
            raise ValueError("Esta série foi extraída para o modo treino: use /training")
        return sanitize(analyze_fight(
            d["series"], d["track_objs"], params["trackId"], params["athlete"],
            track_warnings=d.get("track_warnings"), opponent_height_m=params.get("opponentHeightM"),
            camera_mode=params.get("cameraMode", "handheld"), window=params.get("window"), order=params.get("order"),
        ))

    def calibration(self, sid: str, params: dict, owner: Optional[str]) -> dict:
        d = self._series(sid, owner)
        if d["mode"] != "training":
            raise ValueError("A calibração por altura/referência vale para câmera fixa (modo treino)")
        return sanitize(calibrate(d["series"], height_m=params.get("heightM"), reference=params.get("reference")))

    def kinematics(self, sid: str, params: dict, owner: Optional[str]) -> dict:
        d = self._series(sid, owner)
        series = d["series"]
        if series.multi:
            raise ValueError("Escolha o lutador antes: cinemática exige a série de um único atleta")
        joint = params["joint"]
        if joint not in JOINTS:
            raise ValueError(f"Articulação desconhecida: {joint}")
        kw = {"window": params.get("window"), "order": params.get("order")}
        if params.get("bodyHeightM"):
            kw["body_frame"] = {"heightM": params["bodyHeightM"]}
        else:
            kw["meters_per_pixel"] = params.get("metersPerPixel")
            if not kw["meters_per_pixel"]:
                raise ValueError("Informe metersPerPixel ou bodyHeightM")
        return sanitize({"joint": joint, **joint_kinematics(series, JOINTS[joint], **kw).to_dict()})


__all__ = ["AnalysisService", "JOINTS", "NotFoundError"]
