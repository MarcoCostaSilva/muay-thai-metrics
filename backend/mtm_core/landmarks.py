"""
Índices dos pontos do corpo do MediaPipe Pose (33 landmarks).

Fica separado do extrator de pose para que os demais módulos (e os testes) não
precisem carregar o MediaPipe. Equivalente a ``landmarks.js``.
"""

from __future__ import annotations


class LM:
    """Índices dos pontos usados pelo restante do núcleo."""

    NOSE = 0
    LEFT_SHOULDER = 11
    RIGHT_SHOULDER = 12
    LEFT_ELBOW = 13
    RIGHT_ELBOW = 14
    LEFT_WRIST = 15
    RIGHT_WRIST = 16
    LEFT_INDEX = 19
    RIGHT_INDEX = 20
    LEFT_HIP = 23
    RIGHT_HIP = 24
    LEFT_KNEE = 25
    RIGHT_KNEE = 26
    LEFT_ANKLE = 27
    RIGHT_ANKLE = 28
    LEFT_HEEL = 29
    RIGHT_HEEL = 30
    LEFT_FOOT_INDEX = 31
    RIGHT_FOOT_INDEX = 32


NUM_LANDMARKS = 33
