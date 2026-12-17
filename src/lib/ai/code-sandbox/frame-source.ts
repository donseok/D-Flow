/**
 * 격리 실행 iframe 문서. `sandbox="allow-scripts"`(allow-same-origin 없음) + 엄격한 CSP 로
 * 통신·쿠키·저장소·DOM 접근을 모두 차단하고 Blob Worker 안에서만 사용자 코드를 실행한다.
 */
export const SANDBOX_ATTRIBUTE = 'allow-scripts'

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"

export const SANDBOX_WORKER_SOURCE = `
"use strict";
const send = self.postMessage.bind(self);
const waits = new Map();
const flying = new Set();
let seq = 0;
const text = (e) => { try { return e && e.message ? String(e.name || "Error") + ": " + String(e.message) : String(e); } catch (_) { return "오류"; } };
self.onmessage = async (event) => {
  const m = event.data;
  if (m.t === "ret") {
    const w = waits.get(m.id);
    if (!w) return;
    waits.delete(m.id);
    if (m.ok) w.resolve(m.value); else w.reject(new Error(m.error));
    return;
  }
  if (m.t !== "run") return;
  const screen = Object.create(null);
  for (const name of m.functions) {
    screen[name] = (...args) => {
      const p = new Promise((resolve, reject) => {
        const id = ++seq;
        waits.set(id, { resolve, reject });
        try { send({ t: "call", id, name, args }); } catch (e) { waits.delete(id); reject(new Error("넘길 수 없는 값입니다: " + text(e))); }
      });
      flying.add(p);
      const done = () => flying.delete(p);
      p.then(done, done);
      return p;
    };
  }
  Object.freeze(screen);
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const value = await new AsyncFunction("screen", '"use strict";\\n' + m.code)(screen);
    while (flying.size > 0) await Promise.all(flying);
    send({ t: "done", json: value === undefined ? undefined : JSON.stringify(value) });
  } catch (e) {
    send({ t: "fail", error: text(e) });
  }
};
`

export const SANDBOX_FRAME_HTML = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>
(() => {
  if (parent === window) return;
  const source = ${JSON.stringify(SANDBOX_WORKER_SOURCE).replace(/</g, '\\u003c')};
  const up = (m) => parent.postMessage(m, "*");
  let worker = null;
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const m = event.data;
    if (m && m.t === "run") {
      if (worker) return;
      try {
        worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
      } catch (e) {
        up({ t: "unavailable", error: String(e) });
        return;
      }
      worker.onerror = (e) => up({ t: "unavailable", error: String((e && e.message) || "worker") });
      worker.onmessage = (e) => up(e.data);
      worker.postMessage(m);
    } else if (worker) worker.postMessage(m);
  });
  up({ t: "ready" });
})();
</script>`
