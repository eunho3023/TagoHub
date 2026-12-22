// 잘린 이름은 옆으로 천천히 흘려 다 보이게 (사용자 요청 2026-12-21: "이름 짤리면 옆으로 넘어가서 보이게").
// 글자가 칸보다 길어 "…"로 잘리는 곳만 골라, 잠깐 멈췄다가 끝까지 옆으로 갔다가 다시 처음으로 돌아옴.
// 글을 안쪽 칸(.marq-in)에 담아 transform 으로 밂: 예전 text-indent 는 1px 씩 뚝뚝 끊겼음 (2026-12-23 사용자 "부드럽게 안 움직이는데").
// 화면이 새로 그려져도(정류장 화면은 1초마다) 같은 글자는 흐르던 자리에서 이어서. 움직임 줄이기를 켠 기기에서는 하지 않음 (그대로 "…")

/** 흘릴 곳: 화면 제목·부제, 정류장·노선 이름, 도착 줄 등 한 줄로 자르는 곳 */
export const MARQ_SEL = ".bar-title b, .bar-title small, .rname, .route .grow small, .crow b, .pbox b, .live-row b, .live-row small, .routehead b";
/** 처음 흐르기 전 멈춤 (초, app.css .marq 와 같게) */
export const MARQ_DELAY_S = 1.2;

/** 넘치는 길이(px) → 한 번 오가는 시간(초): 초당 약 35px, 앞뒤로 멈춤 포함 */
export function marqSeconds(over) { return Math.max(6, Math.round((over / 35) * 2 + 4)); }
/** 처음 흐르기 시작한 뒤 [elapsed]초 지났을 때 이어 흐르게 할 animation-delay (초) */
export function marqDelay(elapsed, secs) {
  const e = elapsed <= MARQ_DELAY_S ? elapsed : MARQ_DELAY_S + ((elapsed - MARQ_DELAY_S) % secs);
  return MARQ_DELAY_S - e;
}

const started = new Map();   // 글자 → 처음 흐른 때 (ms)

function fit(el, now) {
  const text = el.textContent;
  const sig = text + "|" + el.clientWidth;
  const old = el.querySelector(":scope > .marq-in");
  if (el.dataset.mq === sig && (old || !el.classList.contains("marq"))) return;
  el.dataset.mq = sig;
  el.classList.remove("marq");
  if (old) old.replaceWith(...old.childNodes);
  const over = el.scrollWidth - el.clientWidth;
  if (over <= 4) return;
  const secs = marqSeconds(over + 6);
  if (!started.has(text)) { if (started.size > 300) started.clear(); started.set(text, now); }
  el.style.setProperty("--marq", -(over + 6) + "px");
  el.style.setProperty("--marq-s", secs + "s");
  const inner = document.createElement("span");
  inner.className = "marq-in";
  inner.style.animationDelay = marqDelay((now - started.get(text)) / 1000, secs).toFixed(3) + "s";
  inner.append(...el.childNodes);
  el.append(inner);
  el.classList.add("marq");
}

export function installMarquee(root = document.getElementById("panel") || document.body) {
  if (typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let frame = 0;
  const scan = () => { frame = 0; const now = performance.now(); for (const el of root.querySelectorAll(MARQ_SEL)) if (el.clientWidth > 0) fit(el, now); };
  const later = () => { if (!frame) frame = setTimeout(scan, 60); };
  new MutationObserver(later).observe(root, { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", () => { for (const el of root.querySelectorAll("[data-mq]")) delete el.dataset.mq; later(); });
  later();
}
