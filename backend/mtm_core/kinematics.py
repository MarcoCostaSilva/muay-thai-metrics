"""
Cinemática: converte a série de keypoints em trajetória suavizada, velocidade e aceleração.

Equivalente a ``kinematics.js``. Método: regressão polinomial local (equivalente ao filtro
Savitzky-Golay), mas com os TIMESTAMPS REAIS de cada quadro (``series.times``). Assim, com
taxa de quadros variável, a velocidade continua correta.

Duas implementações do ajuste local, que devem coincidir (há teste):

* ``_local_fit``: escalar, equações normais + eliminação de Gauss com pivotamento parcial
  (transcrição direta do JS; serve de referência e trata bordas/falhas).
* ``_batched_fit``: vetorizada com NumPy para janelas completas e sem falhas (caminho rápido).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional

import numpy as np

from ._jsmath import js_round
from .landmarks import LM
from .series import PoseSeries, frame_time

#: Razão (distância ombros→quadril) / estatura (altura do ombro ~0,818 H, quadril ~0,530 H).
TORSO_RATIO = 0.288


@dataclass
class Trajectory:
    t: np.ndarray
    x: np.ndarray
    y: np.ndarray
    z: Optional[np.ndarray]
    valid: np.ndarray


@dataclass
class Kinematics:
    t: np.ndarray
    x: np.ndarray
    y: np.ndarray
    vx: np.ndarray
    vy: np.ndarray
    speed: np.ndarray  # m/s
    ax: np.ndarray
    ay: np.ndarray
    accel: np.ndarray  # m/s²
    fps: float

    def to_dict(self) -> dict:
        def conv(a):
            return [float(v) if math.isfinite(v) else None for v in a]

        return {k: (conv(v) if isinstance(v, np.ndarray) else v) for k, v in self.__dict__.items()}


# ------------------------------------------------------------------ #
# 1. Trajetória bruta                                                 #
# ------------------------------------------------------------------ #


def _fill_missing_times(t: np.ndarray, dt0: float) -> None:
    n = len(t)
    finite = np.flatnonzero(np.isfinite(t))
    if len(finite) == 0:
        t[:] = np.arange(n) * dt0
        return
    first = int(finite[0])
    for i in range(first - 1, -1, -1):
        t[i] = t[i + 1] - dt0
    for i in range(first + 1, n):
        if not math.isfinite(t[i]):
            t[i] = t[i - 1] + dt0


def _interpolate_gaps(t: np.ndarray, v: np.ndarray, valid: np.ndarray, max_gap: int) -> None:
    """Interpolação linear de falhas curtas (até ``max_gap`` quadros consecutivos)."""
    n = len(v)
    i = 0
    while i < n:
        if valid[i]:
            i += 1
            continue
        j = i
        while j < n and not valid[j]:
            j += 1
        gap = j - i
        if i > 0 and j < n and gap <= max_gap:
            a, b = i - 1, j
            for k in range(i, j):
                w = (t[k] - t[a]) / (t[b] - t[a])
                v[k] = v[a] + w * (v[b] - v[a])
        i = j


def get_trajectory(
    series: PoseSeries,
    index: int,
    *,
    source: str = "image",
    meters_per_pixel: float = 1.0,
    min_visibility: float = 0.5,
    max_gap_frames: int = 6,
) -> Trajectory:
    """Trajetória (t, x, y[, z]) de um ponto, preenchendo falhas curtas.

    ``source="image"``: pixels × ``meters_per_pixel`` (y cresce para baixo).
    ``source="world"``: metros estimados pelo modelo. Quadros sem dado ficam NaN.
    """
    n = len(series.frames)
    t = np.array([frame_time(series, i) for i in range(n)], dtype=float)
    x = np.full(n, np.nan)
    y = np.full(n, np.nan)
    z = np.full(n, np.nan) if source == "world" else None
    valid = np.zeros(n, dtype=bool)

    _fill_missing_times(t, 1 / series.fps)

    for i, f in enumerate(series.frames):
        if f is None:
            continue
        if source == "world":
            if f.world is None:
                raise ValueError('source="world" exige landmarks world em todos os quadros')
            arr = f.world
        else:
            arr = f.landmarks
        p = arr[index]
        if p[3] < min_visibility:
            continue
        if source == "world":
            x[i], y[i], z[i] = p[0], p[1], p[2]
        else:
            x[i] = p[0] * series.width * meters_per_pixel
            y[i] = p[1] * series.height * meters_per_pixel
        valid[i] = True

    _interpolate_gaps(t, x, valid, max_gap_frames)
    _interpolate_gaps(t, y, valid, max_gap_frames)
    if z is not None:
        _interpolate_gaps(t, z, valid, max_gap_frames)

    valid = np.isfinite(x) & np.isfinite(y)
    return Trajectory(t, x, y, z, valid)


def get_body_relative_trajectory(
    series: PoseSeries,
    index: int,
    *,
    height_m: float,
    min_visibility: float = 0.5,
    max_gap_frames: int = 6,
    scale_frames: int = 15,
) -> Trajectory:
    """Trajetória RELATIVA AO QUADRIL do próprio lutador, com escala quadro a quadro pelo tronco.

    Serve para câmera na mão, panorâmica ou zoom. A velocidade é do membro em relação ao
    quadril (não ao chão) e a escala tem incerteza típica de 10 a 15%.
    """
    if not (height_m is not None and height_m > 0.5):
        raise ValueError("Informe a altura do lutador (bodyFrame.heightM)")

    n = len(series.frames)
    W, H = series.width, series.height
    t = np.array([frame_time(series, i) for i in range(n)], dtype=float)
    x = np.full(n, np.nan)
    y = np.full(n, np.nan)
    raw_mpp = np.full(n, np.nan)
    hip: list = [None] * n

    for i, f in enumerate(series.frames):
        if f is None:
            continue
        L = f.landmarks
        if L[LM.LEFT_HIP][3] < min_visibility or L[LM.RIGHT_HIP][3] < min_visibility:
            continue
        hx = ((L[LM.LEFT_HIP][0] + L[LM.RIGHT_HIP][0]) / 2) * W
        hy = ((L[LM.LEFT_HIP][1] + L[LM.RIGHT_HIP][1]) / 2) * H
        hip[i] = (hx, hy)
        if L[LM.LEFT_SHOULDER][3] >= min_visibility and L[LM.RIGHT_SHOULDER][3] >= min_visibility:
            sx = ((L[LM.LEFT_SHOULDER][0] + L[LM.RIGHT_SHOULDER][0]) / 2) * W
            sy = ((L[LM.LEFT_SHOULDER][1] + L[LM.RIGHT_SHOULDER][1]) / 2) * H
            torso_px = math.hypot(sx - hx, sy - hy)
            if torso_px > 10:
                raw_mpp[i] = (TORSO_RATIO * height_m) / torso_px
    _fill_missing_times(t, 1 / series.fps)

    # escala suavizada por mediana "superior" (reduz o ruído do tamanho do tronco)
    half = scale_frames // 2
    mpp = np.full(n, np.nan)
    for i in range(n):
        win = raw_mpp[max(0, i - half) : min(n - 1, i + half) + 1]
        win = np.sort(win[np.isfinite(win)])
        if len(win):
            mpp[i] = win[len(win) // 2]

    valid = np.zeros(n, dtype=bool)
    for i, f in enumerate(series.frames):
        if f is None or hip[i] is None or not math.isfinite(mpp[i]):
            continue
        p = f.landmarks[index]
        if p[3] < min_visibility:
            continue
        x[i] = (p[0] * W - hip[i][0]) * mpp[i]
        y[i] = (p[1] * H - hip[i][1]) * mpp[i]
        valid[i] = True
    _interpolate_gaps(t, x, valid, max_gap_frames)
    _interpolate_gaps(t, y, valid, max_gap_frames)
    valid = np.isfinite(x) & np.isfinite(y)
    return Trajectory(t, x, y, None, valid)


# ------------------------------------------------------------------ #
# 2. Regressão polinomial local                                       #
# ------------------------------------------------------------------ #


def _solve_linear(A: list, b: list) -> Optional[list]:
    """Eliminação de Gauss com pivotamento parcial; ``None`` se o sistema for singular."""
    n = len(b)
    M = [list(row) + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = c
        for r in range(c + 1, n):
            if abs(M[r][c]) > abs(M[p][c]):
                p = r
        if abs(M[p][c]) < 1e-12:
            return None
        M[c], M[p] = M[p], M[c]
        for r in range(c + 1, n):
            f = M[r][c] / M[c][c]
            for k in range(c, n + 1):
                M[r][k] -= f * M[c][k]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        s = M[r][n]
        for k in range(r + 1, n):
            s -= M[r][k] * x[k]
        x[r] = s / M[r][r]
    return x


def _local_fit(t, v, i: int, half: int, order: int):
    """Ajusta um polinômio de grau ``order`` à janela [i-half, i+half] (só pontos válidos).

    Devolve ``(valor, d1, d2)`` em ``t[i]`` ou ``None`` se faltarem pontos / sistema singular.
    """
    n = len(t)
    lo = max(0, i - half)
    hi = min(n - 1, i + half)
    s = max(1e-6, ((hi - lo) / 2) * ((t[hi] - t[lo]) / max(1, hi - lo)))  # escala de tempo

    m = order + 1
    A = [[0.0] * m for _ in range(m)]
    b = [0.0] * m
    count = 0
    for j in range(lo, hi + 1):
        vj = v[j]
        if not math.isfinite(vj):
            continue
        tau = (t[j] - t[i]) / s
        pw = [1.0]
        for k in range(1, 2 * m):
            pw.append(pw[k - 1] * tau)
        for r in range(m):
            b[r] += pw[r] * vj
            for c in range(m):
                A[r][c] += pw[r + c]
        count += 1
    if count < m:
        return None
    c = _solve_linear(A, b)
    if c is None:
        return None
    return c[0], c[1] / s, (2 * c[2]) / (s * s) if order >= 2 else 0.0


def _batched_fit(t: np.ndarray, v: np.ndarray, idx: np.ndarray, half: int, order: int):
    """Mesmo ajuste de ``_local_fit`` para várias janelas completas ao mesmo tempo."""
    W = 2 * half + 1
    m = order + 1
    cols = idx[:, None] + np.arange(-half, half + 1)[None, :]  # (N, W)
    tt = t[cols]
    vv = v[cols]
    s = np.maximum(1e-6, (2 * half / 2) * ((tt[:, -1] - tt[:, 0]) / max(1, 2 * half)))
    tau = (tt - t[idx][:, None]) / s[:, None]
    V = tau[:, :, None] ** np.arange(m)[None, None, :]  # (N, W, m)
    A = np.einsum("nwi,nwj->nij", V, V)
    b = np.einsum("nwi,nw->ni", V, vv)
    c = np.linalg.solve(A, b[:, :, None])[:, :, 0]
    d2 = (2 * c[:, 2]) / (s * s) if order >= 2 else np.zeros(len(idx))
    return c[:, 0], c[:, 1] / s, d2


def smooth_derivatives(t, v, window: int = 9, order: int = 3, *, force_scalar: bool = False):
    """Suaviza uma série e calcula a 1ª e a 2ª derivadas.

    ``window``: nº de quadros (respeitado exatamente, sem piso; use ímpar).
    ``order``: grau do polinômio (≥ 2). NaN em ``v`` = sem dado (nada é inventado).
    Devolve ``(value, d1, d2)`` como arrays NumPy.
    """
    if order < 2:
        raise ValueError("order deve ser >= 2 para calcular aceleração")
    if window < order + 1:
        raise ValueError("window deve ter pelo menos order + 1 quadros")
    half = window // 2
    t = np.asarray(t, dtype=float)
    v = np.asarray(v, dtype=float)
    n = len(v)
    value = np.full(n, np.nan)
    d1 = np.full(n, np.nan)
    d2 = np.full(n, np.nan)

    finite = np.isfinite(v)
    done = np.zeros(n, dtype=bool)

    # Caminho rápido: janelas completas, sem NaN e com tempos estritamente crescentes.
    if not force_scalar and n > 2 * half and np.all(np.diff(t) > 1e-9):
        cand = np.arange(half, n - half)
        bad = np.convolve(~finite, np.ones(2 * half + 1), mode="valid") > 0  # janela com NaN
        idx = cand[~bad & finite[half : n - half]]
        if len(idx):
            try:
                a, b, c = _batched_fit(t, v, idx, half, order)
                ok = np.isfinite(a) & np.isfinite(b) & np.isfinite(c)
                value[idx[ok]], d1[idx[ok]], d2[idx[ok]] = a[ok], b[ok], c[ok]
                done[idx[ok]] = True
            except np.linalg.LinAlgError:
                pass

    tl, vl = t.tolist(), v.tolist()
    for i in np.flatnonzero(finite & ~done):  # bordas e janelas com falhas: caminho escalar
        fit = _local_fit(tl, vl, int(i), half, order)
        if fit is None:
            continue
        value[i], d1[i], d2[i] = fit
    return value, d1, d2


# ------------------------------------------------------------------ #
# 3. API principal                                                    #
# ------------------------------------------------------------------ #


def default_window(fps: float, window_ms: float = 60) -> int:
    """Janela sugerida (nº ímpar de quadros) para cobrir ~60 ms, entre 5 e 15 quadros.

    A 240 fps → 15; a 120 fps → 7; a 60 fps → 5.
    """
    w = js_round((window_ms / 1000) * fps)
    if w % 2 == 0:
        w += 1
    return min(15, max(5, w))


def joint_kinematics(
    series: PoseSeries,
    index: int,
    *,
    meters_per_pixel: Optional[float] = None,
    body_frame: Optional[dict] = None,
    source: str = "image",
    min_visibility: float = 0.5,
    max_gap_frames: int = 6,
    window: Optional[int] = None,
    order: Optional[int] = None,
) -> Kinematics:
    """Posição suavizada, velocidade e aceleração de uma articulação.

    Com ``body_frame={"heightM": ...}`` usa o referencial do corpo (câmera na mão).
    """
    if body_frame:
        traj = get_body_relative_trajectory(
            series,
            index,
            height_m=body_frame.get("heightM"),
            min_visibility=min_visibility,
            max_gap_frames=max_gap_frames,
        )
    else:
        traj = get_trajectory(
            series,
            index,
            source=source,
            meters_per_pixel=1.0 if meters_per_pixel is None else meters_per_pixel,
            min_visibility=min_visibility,
            max_gap_frames=max_gap_frames,
        )
    window = window if window is not None else default_window(series.fps)
    order = order if order is not None else 3

    xv, x1, x2 = smooth_derivatives(traj.t, traj.x, window, order)
    yv, y1, y2 = smooth_derivatives(traj.t, traj.y, window, order)
    speed = np.hypot(x1, y1)
    accel = np.hypot(x2, y2)  # módulo do vetor (inclui a parte centrípeta, comum em chutes circulares)
    return Kinematics(traj.t, xv, yv, x1, y1, speed, x2, y2, accel, series.fps)


def peak(values) -> tuple:
    """Maior valor finito de um vetor e seu índice: ``(valor, índice)``."""
    best, at = -math.inf, -1
    for i, v in enumerate(values):
        if math.isfinite(v) and v > best:
            best, at = float(v), i
    return best, at
