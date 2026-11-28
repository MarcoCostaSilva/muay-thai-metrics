"""
FrameClock: posiciona o vídeo num instante e devolve o instante REAL do quadro mostrado.
Equivalente a ``frameSeek.js`` (``FrameClock``).

Por quê: depois de pedir o instante ``t``, o instante que o leitor reporta como "atual" é o
PEDIDO, não o do quadro exibido. Em vídeo de taxa variável (celular) isso erra o tempo de cada
quadro e, portanto, a velocidade. O timestamp (PTS) que acompanha o quadro decodificado é o
tempo certo.

Contrato da fonte de vídeo (``FrameSource``):

* ``supports_frame_time``: a fonte informa o timestamp real do quadro apresentado;
* ``seek_to(t)``: posiciona em ``t`` e devolve o timestamp do quadro NOVO apresentado, ou
  ``None`` se nenhum quadro novo veio (o seek caiu no mesmo quadro já exibido, ou a fonte não
  entregou o timestamp);
* ``current_time``: o instante pedido por último (o que um player reportaria como "atual");
* ``hidden``: ``True`` quando a fonte não consegue entregar timestamps no momento (no
  navegador, aba em segundo plano). Em leitura de arquivo é sempre ``False``.

Limites (iguais aos do JS):

* sem timestamp (``supports_frame_time`` falso) usamos o tempo pedido e contamos "aproximado";
* se o seek cair no mesmo quadro já mostrado, devolvemos ``repeated=True`` e o chamador deve
  descartar o quadro repetido.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Protocol


class FrameSource(Protocol):
    supports_frame_time: bool
    hidden: bool
    current_time: float

    def seek_to(self, t: float) -> Optional[float]: ...


@dataclass(frozen=True)
class SeekResult:
    time: float
    exact: bool
    repeated: bool


class FrameClock:
    def __init__(self, source: FrameSource, max_misses: int = 6):
        """``max_misses``: esperas perdidas, sem nenhum sucesso, até desistir do método exato."""
        self.source = source
        self.max_misses = max_misses
        self.exact_mode: bool = bool(source.supports_frame_time)
        self.exact = 0
        self.approximate = 0
        self.repeated = 0
        self.timeouts = 0
        self.last_time: Optional[float] = None

    @property
    def stats(self) -> dict:
        return {"exact": self.exact, "approximate": self.approximate, "repeated": self.repeated}

    def seek(self, t: float) -> SeekResult:
        """Posiciona em ``t`` e devolve ``SeekResult(time, exact, repeated)``."""
        src = self.source
        if not self.exact_mode:
            return self._approx(t)

        media_time = src.seek_to(t)
        if media_time is not None:
            self.exact += 1
            self.last_time = media_time
            return SeekResult(media_time, True, False)

        # Nenhum quadro novo
        self.timeouts += 1
        hidden = bool(getattr(src, "hidden", False))
        if self.exact == 0 and self.timeouts >= self.max_misses:
            self.exact_mode = False  # esta fonte não entrega o timestamp
        if not hidden and self.exact > 0 and self.last_time is not None:
            # o método já funcionou antes: o seek caiu no mesmo quadro que já estava na tela
            self.repeated += 1
            return SeekResult(self.last_time, True, True)
        self.approximate += 1
        return SeekResult(src.current_time, False, False)

    def _approx(self, t: float) -> SeekResult:
        self.source.seek_to(t)
        self.approximate += 1
        return SeekResult(self.source.current_time, False, False)
