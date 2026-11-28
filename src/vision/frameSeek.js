/**
 * frameSeek.js
 * ---------------------------------------------------------------
 * Posiciona o vídeo num instante e devolve o instante REAL do quadro mostrado.
 *
 * Por quê: depois de `video.currentTime = t` e do evento "seeked", `currentTime` devolve o
 * instante PEDIDO, não o do quadro exibido. Em vídeo de taxa variável (celular) isso erra o
 * tempo de cada quadro e, portanto, a velocidade. `requestVideoFrameCallback` informa o
 * `mediaTime` do quadro apresentado, que é o tempo certo.
 *
 * Limites:
 *  • precisa de requestVideoFrameCallback (Chrome, Edge, Safari 15.4+, Firefox 132+);
 *  • o callback NÃO dispara com a aba em segundo plano: nesse caso (ou se o navegador não
 *    suportar) usamos o tempo pedido e contamos como "aproximado" (ver stats);
 *  • se o seek cair no mesmo quadro já mostrado, o callback não dispara: devolvemos
 *    `repeated: true` e o chamador descarta o quadro repetido.
 */

function waitSeeked(video) {
  return new Promise((resolve, reject) => {
    const ok = () => {
      video.removeEventListener("error", bad);
      resolve();
    };
    const bad = () => {
      video.removeEventListener("seeked", ok);
      reject(new Error("Erro ao posicionar o vídeo"));
    };
    video.addEventListener("seeked", ok, { once: true });
    video.addEventListener("error", bad, { once: true });
  });
}

export class FrameClock {
  /**
   * @param {HTMLVideoElement} video
   * @param {{ timeoutMs?: number, maxMisses?: number }} [opts]
   *   timeoutMs: quanto esperar pelo callback do quadro; maxMisses: quantas esperas perdidas,
   *   sem nenhum sucesso, até desistir do método exato e usar o tempo pedido.
   */
  constructor(video, { timeoutMs = 400, maxMisses = 6 } = {}) {
    this.video = video;
    this.timeoutMs = timeoutMs;
    this.maxMisses = maxMisses;
    this.exactMode = typeof video.requestVideoFrameCallback === "function";
    this.exact = 0;
    this.approximate = 0;
    this.repeated = 0;
    this.timeouts = 0;
    this.lastTime = null;
  }

  /** @returns {{ exact:number, approximate:number, repeated:number }} */
  get stats() {
    return { exact: this.exact, approximate: this.approximate, repeated: this.repeated };
  }

  /** Posiciona em t e devolve { time, exact, repeated }. */
  async seek(t) {
    const v = this.video;
    if (!this.exactMode) return this.#approx(t);

    let seeked = false;
    let cbId = null;
    const frame = new Promise((resolve) => {
      cbId = v.requestVideoFrameCallback((_now, meta) => resolve(meta.mediaTime));
    });
    const seekDone = waitSeeked(v).then(() => {
      seeked = true;
    });
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), this.timeoutMs);
    });

    v.currentTime = t;
    const mediaTime = await Promise.race([frame, timeout]);
    clearTimeout(timer);
    if (mediaTime !== null) {
      await seekDone; // garante que o seek terminou antes de seguir
      this.exact++;
      this.lastTime = mediaTime;
      return { time: mediaTime, exact: true, repeated: false };
    }

    // O callback não veio a tempo
    try {
      v.cancelVideoFrameCallback(cbId);
    } catch {
      /* ignora */
    }
    if (!seeked) await seekDone;
    this.timeouts++;

    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (this.exact === 0 && this.timeouts >= this.maxMisses) this.exactMode = false; // este navegador/aba não entrega o callback
    if (!hidden && this.exact > 0 && this.lastTime !== null) {
      // aba visível e o método já funcionou antes: o seek caiu no mesmo quadro que já estava na tela
      this.repeated++;
      return { time: this.lastTime, exact: true, repeated: true };
    }
    this.approximate++;
    return { time: v.currentTime, exact: false, repeated: false };
  }

  async #approx(t) {
    const v = this.video;
    const done = waitSeeked(v);
    v.currentTime = t;
    await done;
    this.approximate++;
    return { time: v.currentTime, exact: false, repeated: false };
  }
}
