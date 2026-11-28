"""
Dados sintéticos para os testes (porte de ``helpers.js``): trajetórias de golpe com velocidade
real CONHECIDA. Nenhum teste usa vídeo real nem o navegador. O gerador pseudo-aleatório e a
ordem de consumo dos números aleatórios são idênticos aos do JS, para que as duas
implementações recebam exatamente os mesmos dados nos testes de equivalência.
"""

import functools
import math

import numpy as np

from mtm_core._jsmath import js_round

from mtm_core.landmarks import LM
from mtm_core.series import Frame, Pose, PoseSeries

W = 1920
H = 1080
MPP = 0.002  # metros por pixel dos testes de câmera fixa


def bump(t, t0, d):
    """Subida suave de 0 a 1 entre t0 e t0+d (cosseno)."""
    s = min(1.0, max(0.0, (t - t0) / d))
    return (1 - math.cos(math.pi * s)) / 2


def rng(seed=1):
    state = [seed]

    def r():
        state[0] = (state[0] * 16807) % 2147483647
        return state[0] / 2147483647

    return r


def gauss(r):
    return math.sqrt(-2 * math.log(r() or 1e-9)) * math.cos(2 * math.pi * r())


def empty_landmarks():
    lm = np.zeros((33, 4))
    lm[:, 0] = 0.5
    lm[:, 1] = 0.5
    lm[:, 3] = 1
    return lm


def wrist_series(fps, strikes, duration=1.2, noise_px=0, seed=5):
    """Série de UM atleta em câmera fixa com o punho esquerdo seguindo x(t) (metros).

    ``strikes``: lista de ``{t0, L, dOut, dBack}`` (extensão L em dOut s, retorno em dBack s).
    """
    r = rng(seed)
    n = js_round(fps * duration)
    frames = []
    for i in range(n):
        t = i / fps
        x = 0.0
        for s in strikes:
            x += s["L"] * (bump(t, s["t0"], s["dOut"]) - bump(t, s["t0"] + s["dOut"], s["dBack"]))
        lm = empty_landmarks()
        lm[LM.LEFT_WRIST] = [0.4 + (x / MPP + noise_px * gauss(r)) / W, 0.4 + (noise_px * gauss(r)) / H, 0, 1]
        frames.append(Frame(t=t, landmarks=lm, world=None))
    return PoseSeries(fps=fps, width=W, height=H, duration=duration, frames=frames)


def extension_for(v, d_out):
    """Extensão L (m) para um pico de velocidade ``v`` (m/s) num movimento de cosseno em ``d_out`` s."""
    return (v * 2 * d_out) / math.pi


def _body(person, t):
    k = person["h"] / 1.8
    d = person["d"]
    h = person["h"]
    torso = 0.288 * h
    L = [[0.0, 0.0, 0.95] for _ in range(33)]

    def set_(j, x, y):
        L[j] = [x, y, 0.95]

    set_(LM.NOSE, 0.05 * d, -torso - 0.2 * k)
    set_(LM.LEFT_SHOULDER, -0.19 * k, -torso)
    set_(LM.RIGHT_SHOULDER, 0.19 * k, -torso)
    set_(LM.LEFT_HIP, -0.09 * k, 0)
    set_(LM.RIGHT_HIP, 0.09 * k, 0)
    set_(LM.LEFT_KNEE, -0.1 * k, 0.27 * h)
    set_(LM.RIGHT_KNEE, 0.1 * k, 0.27 * h)
    set_(LM.LEFT_ANKLE, -0.12 * k, 0.5 * h)
    set_(LM.RIGHT_ANKLE, 0.12 * k, 0.5 * h)
    set_(LM.LEFT_HEEL, -0.12 * k - 0.05 * d, 0.52 * h)
    set_(LM.RIGHT_HEEL, 0.12 * k - 0.05 * d, 0.52 * h)
    set_(LM.LEFT_FOOT_INDEX, -0.12 * k + 0.15 * d, 0.52 * h)
    set_(LM.RIGHT_FOOT_INDEX, 0.12 * k + 0.15 * d, 0.52 * h)
    set_(LM.LEFT_ELBOW, 0.1 * d, -0.35 * k)
    set_(LM.RIGHT_ELBOW, 0.1 * d, -0.35 * k)
    set_(LM.LEFT_WRIST, 0.25 * d * k, -0.45 * k)
    set_(LM.RIGHT_WRIST, 0.25 * d * k, -0.45 * k)

    if person["id"] == "A":
        ext = 0.0
        for t0 in (2, 5, 8, 11):  # 4 jabs
            ext += bump(t, t0, 0.2) - bump(t, t0 + 0.2, 0.3)
        set_(LM.LEFT_WRIST, (0.25 + 0.6 * ext) * d, -0.45 * k)
        x = bump(t, 13, 0.2) - bump(t, 13.2, 0.3)  # 1 direto
        set_(LM.RIGHT_WRIST, (0.25 + 0.6 * x) * d, -0.45 * k)
    else:
        sp = bump(t, 6, 0.25) - bump(t, 6.25, 0.35)  # 1 chute circular
        set_(LM.LEFT_ANKLE, -0.12 * k + 0.8 * sp * d, 0.5 * h - 0.6 * math.sin(math.pi * min(1, sp)))
        st = bump(t, 9, 0.2) - bump(t, 9.2, 0.3)  # 1 PASSO rápido (sobe só 8 cm)
        set_(LM.RIGHT_ANKLE, 0.12 * k + 0.5 * st * d, 0.5 * h - 0.08 * math.sin(math.pi * min(1, st)))
    return L


def make_fight(fps=30, dur=16, seed=11, pan=150, zoom_gain=0.3, dropout=True):
    """Luta sintética: A (1,80 m) golpeia com a mão e B (1,75 m) dá um chute e um passo; câmera
    com panorâmica e zoom; ordem das pessoas embaralhada; 2% de quadros sem ninguém e 5% com uma
    só. Devolve ``(series, truth)`` com ``truth[i]`` = ids das pessoas na ordem em que aparecem."""
    r = rng(seed)
    WW, HH = 476, 848
    people = [{"id": "A", "hx": -0.5, "h": 1.8, "d": 1}, {"id": "B", "hx": 0.5, "h": 1.75, "d": -1}]
    frames, truth, times = [], [], []
    n = math.floor(fps * dur)
    for i in range(n):
        t = i / fps
        times.append(t)
        if dropout and r() < 0.02:
            frames.append(None)
            truth.append([])
            continue
        scale = 250 * (1 + (zoom_gain * t) / dur)
        pan_x = pan * math.sin((2 * math.pi * t) / 3)
        lst = [{"p": p, "L": _body(p, t)} for p in people]
        if dropout and r() < 0.05:
            lst = [lst[math.floor(r() * 2)]]
        # list.sort(() => r() - 0.5) do JS: mesma ordem de chamadas do comparador (TimSort)
        lst.sort(key=functools.cmp_to_key(lambda a, b: r() - 0.5))
        truth.append([o["p"]["id"] for o in lst])
        poses = []
        for o in lst:
            lm = np.array(
                [[(238 + pan_x + (o["p"]["hx"] + x) * scale) / WW, (560 + y * scale) / HH, 0, v] for x, y, v in o["L"]]
            )
            poses.append(Pose(landmarks=lm))
        frames.append(Frame(t=t, poses=poses))
    return PoseSeries(fps=fps, width=WW, height=HH, duration=dur, frames=frames, times=times, multi=True), truth
