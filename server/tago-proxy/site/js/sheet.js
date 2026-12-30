// 아래에서 끌어올리는 시트 (지도 앱 홈처럼): 조금(peek)·절반(half)·전체(full) 세 자리에 멈춤.
// 손잡이·머리줄은 끌어서, 내용은 전체가 아닐 때 위로 밀면 시트가 올라오고 전체에서 맨 위일 때 아래로 밀면 내려감.
// 놓으면 가까운 자리로 (빠르게 튕기면 그 방향 다음 자리). 움직임은 app.css .hsheet (끝에서 천천히 멈추는 곡선)

export const PEEK_PX = 176;

/** 세 자리의 "보이는 높이"(px). host 는 시트가 들어 있는 칸, top 은 전체일 때 위에서 비울 높이 */
export function snapHeights(hostH, top) {
  const full = Math.max(PEEK_PX, hostH - top);
  return { peek: Math.min(PEEK_PX, full), half: Math.min(full, Math.max(PEEK_PX, Math.round(hostH * 0.5))), full };
}

/** 놓았을 때 갈 자리: 빠르게 튕겼으면(v px/ms, 위가 +) 그 방향 다음 자리, 아니면 가장 가까운 자리 */
export function pickSnap(h, v, snaps) {
  const order = ["peek", "half", "full"];
  if (Math.abs(v) > 0.45) {
    const up = v > 0;
    const next = up ? order.find((k) => snaps[k] > h + 8) : [...order].reverse().find((k) => snaps[k] < h - 8);
    return next || (up ? "full" : "peek");
  }
  return order.reduce((best, k) => (Math.abs(snaps[k] - h) < Math.abs(snaps[best] - h) ? k : best), "peek");
}

/**
 * sheet: 시트 칸, host: 시트가 들어 있는 칸(높이 기준), body: 스크롤되는 내용, grab: 끄는 손잡이·머리줄들,
 * topOf(): 전체일 때 위에서 비울 높이 (떠 있는 검색창 아래까지). onChange(state)
 */
export function bottomSheet({ sheet, host, body, grab = [], topOf = () => 0, start = "half", onChange = () => {}, onDismiss = null }) {
  let state = start, h = 0, snaps = null;
  const measure = () => { snaps = snapHeights(host.clientHeight, topOf()); sheet.style.height = snaps.full + "px"; };
  const place = (px, animate) => {
    h = px;
    sheet.classList.toggle("drag", !animate);
    sheet.style.transform = `translateY(${Math.round(snaps.full - px)}px)`;
    // 지도 위 카드(장소·정류장)가 시트 위에 뜨도록 보이는 높이를 알려 줌 (가려서 시트를 내려야 주소가 보였음, 사용자 보고 2026-12-21)
    host.style.setProperty("--sheetvis", Math.round(px) + "px");
    sheet.dataset.state = state;
    grab[0]?.setAttribute("aria-expanded", String(state !== "peek"));
    body.style.overflowY = state === "full" ? "auto" : "hidden";
  };
  const set = (next, animate = true) => {
    if (!snaps) measure();
    const was = state;
    state = next;
    place(snaps[next], animate);
    // 전체에서 내려오면 내용을 맨 위로 (첫 카드가 잘려 보이지 않게)
    if (next !== "full" && body.scrollTop > 0) body.scrollTo({ top: 0, behavior: animate ? "smooth" : "auto" });
    if (was !== next) onChange(next);
  };

  // 끌기: 시작 높이 + 움직인 만큼 (위로 = +). 맨 위·맨 아래를 넘으면 고무줄처럼 덜 따라옴
  let sy = 0, sh = 0, last = [], dragging = false;
  const begin = (y) => { measure(); sy = y; sh = h; last = [[performance.now(), y]]; dragging = true; };
  const move = (y) => {
    let nh = sh + (sy - y);
    if (nh > snaps.full) nh = snaps.full + (nh - snaps.full) / 4;
    if (nh < snaps.peek) nh = snaps.peek - (snaps.peek - nh) / 4;
    last.push([performance.now(), y]);
    if (last.length > 5) last.shift();
    place(nh, false);
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    const [t0, y0] = last[0], [t1, y1] = last[last.length - 1];
    const v = t1 > t0 ? (y0 - y1) / (t1 - t0) : 0;
    // 조금 자리보다 더 끌어내리면(또는 조금에서 아래로 튕기면) 닫기 (노선 화면: 화면 나가기, 사용자 요청 2026-12-21)
    if (onDismiss && (h < snaps.peek - 60 || (state === "peek" && v < -0.45 && h < snaps.peek))) { onDismiss(); return; }
    set(pickSnap(h, v, snaps));
  };

  // 손잡이·머리줄: 마우스·손가락 모두 (누르기만 하면 단추는 그대로 눌림)
  for (const g of grab) {
    let moved = false, down = false, gy = 0;
    g.addEventListener("pointerdown", (e) => { down = true; moved = false; gy = e.clientY; });
    g.addEventListener("pointermove", (e) => {
      if (!down) return;
      if (!moved && Math.abs(e.clientY - gy) > 6) { moved = true; begin(gy); try { g.setPointerCapture(e.pointerId); } catch { /* */ } }
      if (moved) move(e.clientY);
    });
    const up = () => { if (down && moved) end(); down = false; };
    g.addEventListener("pointerup", up);
    g.addEventListener("pointercancel", up);
    // 끈 뒤 손을 떼면 click 이 생김: 그건 무시
    g.addEventListener("click", (e) => { if (moved) { e.stopImmediatePropagation(); e.preventDefault(); moved = false; } }, true);
  }
  // 손잡이는 단추: 화면 읽기·키보드로도 (Enter·위아래 화살표)
  if (grab[0]) {
    grab[0].setAttribute("role", "button");
    grab[0].tabIndex = 0;
    grab[0].addEventListener("keydown", (e) => {
      const order = ["peek", "half", "full"], i = order.indexOf(state);
      if (e.key === "Enter" || e.key === " ") set(state === "half" ? "full" : "half");
      else if (e.key === "ArrowUp") set(order[Math.min(2, i + 1)]);
      else if (e.key === "ArrowDown") set(order[Math.max(0, i - 1)]);
      else return;
      e.preventDefault();
    });
  }
  // 손잡이를 누르기만 하면: 조금 ↔ 절반
  grab[0]?.addEventListener("click", () => set(state === "peek" ? "half" : state === "half" ? "full" : "half"));

  // 내용 위에서 손가락: 전체가 아니면 위로 밀 때 시트를 올림, 전체에서 맨 위면 아래로 밀 때 내림 (그 밖엔 내용 스크롤)
  let ty = 0, mode = null;
  body.addEventListener("touchstart", (e) => { ty = e.touches[0].clientY; mode = null; }, { passive: true });
  body.addEventListener("touchmove", (e) => {
    const y = e.touches[0].clientY, dy = ty - y;   // 위로 = +
    if (mode === null && Math.abs(dy) > 6) {
      mode = (state !== "full") || (body.scrollTop <= 0 && dy < 0) ? "sheet" : "scroll";
      if (mode === "sheet") begin(ty);
    }
    if (mode === "sheet") { e.preventDefault(); move(y); }
  }, { passive: false });
  body.addEventListener("touchend", () => { if (mode === "sheet") end(); mode = null; });
  body.addEventListener("touchcancel", () => { if (mode === "sheet") end(); mode = null; });

  const onResize = () => { measure(); place(snaps[state], false); };
  addEventListener("resize", onResize);
  measure();
  place(snaps[state], false);
  return {
    set,
    get state() { return state; },
    destroy() { removeEventListener("resize", onResize); },
  };
}
