"""
mtm_core: núcleo de processamento do Muay Thai Metrics (independente de framework web).

Módulos: landmarks, series, frame_clock, video, pose_extractor, calibration, kinematics,
tracker, strike_detector, power_index, pipeline, serialization.
"""

from .landmarks import LM
from .pipeline import ANALYSIS_VERSION

__all__ = ["LM", "ANALYSIS_VERSION"]
