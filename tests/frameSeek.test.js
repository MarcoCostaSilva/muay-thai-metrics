import test from "node:test";
import assert from "node:assert/strict";
import { FrameClock } from "../src/vision/frameSeek.js";

/**
 * Vídeo falso que imita o Chrome: depois de `currentTime = t`, `currentTime` devolve o instante
 * PEDIDO; o quadro mostrado é o último com tempo <= t, e requestVideoFrameCallback informa o
 * mediaTime dele (só quando um quadro NOVO é apresentado).
 */
function fakeVideo(frameTimes, { callbackWorks = true, supportsCallback = true } = {}) {
  const v = new EventTarget();
  let requested = 0;
  let shown = null;
  let pending = [];
  v.currentTime = 0;
  Object.defineProperty(v, "currentTime", {
    get: () => requested,
    set: (t) => {
      requested = t;
      setTimeout(() => {
        const frame = [...frameTimes].reverse().find((f) => f <= t) ?? frameTimes[0];
        const isNew = frame !== shown;
        shown = frame;
        v.dispatchEvent(new Event("seeked"));
        if (isNew && callbackWorks) {
          const cbs = pending;
          pending = [];
          setTimeout(() => cbs.forEach((cb) => cb(0, { mediaTime: frame })), 0);
        }
      }, 1);
    },
  });
  if (supportsCallback) {
    v.requestVideoFrameCallback = (cb) => {
      pending.push(cb);
      return pending.length;
    };
    v.cancelVideoFrameCallback = () => {
      pending = [];
    };
  }
  return v;
}

globalThis.document = { visibilityState: "visible" };

test("taxa variável: devolve o instante REAL do quadro, não o pedido", async () => {
  const frames = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2];
  const clock = new FrameClock(fakeVideo(frames), { timeoutMs: 50 });
  const got = [];
  for (const t of [0.01, 0.035, 0.06, 0.09, 0.125, 0.15, 0.18]) got.push((await clock.seek(t)).time);
  assert.deepEqual(got, [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16]);
  assert.equal(clock.stats.exact, 7);
  assert.equal(clock.stats.approximate, 0);
});

test("o método antigo (currentTime) erra no mesmo vídeo", async () => {
  const frames = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2];
  const clock = new FrameClock(fakeVideo(frames, { supportsCallback: false }));
  const r = await clock.seek(0.125);
  assert.equal(r.exact, false);
  assert.equal(r.time, 0.125); // o quadro mostrado era o de 0,11 s
  assert.equal(clock.stats.approximate, 1);
});

test("sem requestVideoFrameCallback: usa o tempo pedido e conta como aproximado", async () => {
  const clock = new FrameClock(fakeVideo([0, 0.04, 0.08], { supportsCallback: false }));
  await clock.seek(0.05);
  await clock.seek(0.07);
  assert.deepEqual(clock.stats, { exact: 0, approximate: 2, repeated: 0 });
});

test("callback que nunca dispara (aba em segundo plano): desiste do método exato e segue rápido", async () => {
  globalThis.document = { visibilityState: "hidden" };
  const clock = new FrameClock(fakeVideo([0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32], { callbackWorks: false }), { timeoutMs: 5, maxMisses: 3 });
  for (let i = 0; i < 9; i++) await clock.seek(i * 0.04 + 0.02);
  assert.equal(clock.exactMode, false);
  assert.equal(clock.stats.exact, 0);
  assert.equal(clock.stats.approximate, 9);
  globalThis.document = { visibilityState: "visible" };
});

test("seek que cai no mesmo quadro já exibido é sinalizado como repetido", async () => {
  const clock = new FrameClock(fakeVideo([0, 0.1, 0.2]), { timeoutMs: 20 });
  const a = await clock.seek(0.12);
  const b = await clock.seek(0.15); // mesmo quadro (0,1)
  assert.equal(a.time, 0.1);
  assert.equal(b.repeated, true);
  assert.equal(b.time, 0.1);
  assert.equal(clock.stats.repeated, 1);
});
