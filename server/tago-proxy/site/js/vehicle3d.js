// 지도 위 달리는 차량 그림: 위에서 비스듬히 본 버스·전철·기차 (2026-12-31 사용자 "디자인 그래픽, 애니메이션을 이런식으로 해줘").
// 바닥부터 지붕까지 얇은 층을 조금씩 위로 올려 쌓아 그려서, 어느 쪽으로 돌아도 옆면 창과 두께가 보임. 진행 방향으로 부드럽게 돎.
// 앱 VehicleArt.kt 와 같은 치수·색. 노선 번호는 읽기 쉽게 돌리지 않고 지붕 위에 똑바로.

/** 종류별 너비·길이(1 = 화면 1px)와 모서리. nose: 앞이 뾰족한 정도 */
export const SPEC = {
  bus: { w: 20, l: 38, r: 4.8, nose: 0 },
  metro: { w: 17, l: 43, r: 5.5, nose: 0 },
  rail: { w: 15, l: 46, r: 5, nose: 11 },
};
/** 바닥에서 지붕까지 층 수 (층마다 위로 1) */
export const LAYERS = 9;
const GLASS = "#1d2733", SKIRT = "#59626d", SHELL = "#f5f7f9", ROOF = "#ffffff";

/** 0~360 */
export const norm360 = (d) => ((d % 360) + 360) % 360;
/** a 에서 b 로 가까운 쪽으로 돌 각도 (-180~180) */
export const turnBy = (a, b) => ((b - a + 540) % 360 + 360) % 360 - 180;
/** 색을 어둡게(k<1)·밝게(k>1, 흰색 쪽으로) */
export function shade(hex, k) {
  const h = String(hex || "").replace("#", ""), f = h.length === 3 ? h.replace(/./g, "$&$&") : h, n = parseInt(f, 16);
  if (f.length !== 6 || Number.isNaN(n)) return hex;
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(k <= 1 ? v * k : v + (255 - v) * (k - 1)));
  return "#" + c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
}
/** 지붕에 넣기엔 긴 이름(행선지·시각)은 간판처럼 */
export const isSign = (no) => { const s = String(no); return s.length > 5 || (s.length > 3 && /[가-힣]{4}|:/.test(s)); };
export const kindOf = (b) => (b.rail ? "rail" : b.train ? "metro" : "bus");
/** 그 방향으로 놓았을 때 가운데에서 위쪽 끝까지 (말풍선 자리) */
export function halfHeight(kind, deg) {
  const s = SPEC[kind], a = (deg * Math.PI) / 180;
  return (Math.abs(Math.cos(a)) * s.l + Math.abs(Math.sin(a)) * s.w) / 2 + LAYERS / 2;
}
/** 그림 한 변 (어느 쪽으로 돌아도 다 들어감) */
export const boxOf = (kind) => 2 * Math.ceil(Math.hypot(SPEC[kind].w, SPEC[kind].l) / 2 + LAYERS / 2 + 4);

/** 차 테두리 (앞이 -y). grow 만큼 넓힘 */
function outline(c, s, grow = 0) {
  const x = s.w / 2 + grow, y = s.l / 2 + grow, r = s.r + grow, n = s.nose;
  c.beginPath();
  if (n) { c.moveTo(-x, -y + n); c.quadraticCurveTo(-x * 0.8, -y, 0, -y); c.quadraticCurveTo(x * 0.8, -y, x, -y + n); }
  else { c.moveTo(-x, -y + r); c.quadraticCurveTo(-x, -y, -x + r, -y); c.lineTo(x - r, -y); c.quadraticCurveTo(x, -y, x, -y + r); }
  c.lineTo(x, y - r); c.quadraticCurveTo(x, y, x - r, y); c.lineTo(-x + r, y); c.quadraticCurveTo(-x, y, -x, y - r);
  c.closePath();
}
function box(c, x, y, w, h, r, fill) {
  c.beginPath();
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
  c.closePath(); c.fillStyle = fill; c.fill();
}

/** 차 한 대를 (0,0) 가운데에 그림. deg: 북쪽 0도·시계 방향. known 이 false 면 앞뒤를 모르는 차라 앞유리·전조등 없이 */
export function drawVehicle(c, { kind, color, deg = 0, known = true }) {
  const s = SPEC[kind], rad = (deg * Math.PI) / 180, bus = kind === "bus", top = LAYERS / 2;
  const at = (dx, dy, f) => { c.save(); c.translate(dx, dy); c.rotate(rad); f(); c.restore(); };
  // 바닥 그림자
  for (const [g, a] of [[2.2, 0.1], [0.8, 0.16]]) at(2, top + 1.5, () => { outline(c, s, g); c.fillStyle = `rgba(0,0,0,${a})`; c.fill(); });
  // 흰 테두리 (위성 사진·어두운 지도에서도 또렷하게)
  for (let i = 0; i <= LAYERS; i++) at(0, top - i, () => { outline(c, s, 1.3); c.fillStyle = "#fff"; c.fill(); });
  const body = bus ? shade(color, 0.72) : SHELL, wins = kind === "rail" ? 7 : 5;
  for (let i = 0; i < LAYERS; i++) at(0, top - i, () => {
    const glass = i >= 4 && i <= 6;
    outline(c, s);
    c.fillStyle = i === 0 ? "#22282f" : i === 1 ? (bus ? shade(color, 0.5) : SKIRT) : i === 2 && !bus ? color : glass ? GLASS : body;
    c.fill();
    // 창 사이 기둥 (옆면에서만 보임: 위층이 가운데를 덮음)
    if (glass) for (let k = 1; k < wins; k++) { const y = -s.l / 2 + 5 + ((s.l - 9) * k) / wins; c.fillStyle = body; c.fillRect(-s.w / 2, y - 0.6, s.w, 1.2); }
  });
  // 지붕
  at(0, top - LAYERS, () => {
    outline(c, s);
    c.fillStyle = bus ? color : ROOF; c.fill();
    c.save(); c.clip();
    const w = s.w, l = s.l, g = c.createLinearGradient(-w / 2, 0, w / 2, 0);
    if (!bus) { c.fillStyle = color; c.fillRect(-w * 0.27, -l / 2, w * 0.54, l); }
    g.addColorStop(0, "rgba(255,255,255,.34)"); g.addColorStop(0.35, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(0,0,0,.16)");
    c.fillStyle = g; c.fillRect(-w / 2, -l / 2, w, l);
    c.restore();
    // 지붕 위 에어컨
    const ac = bus ? shade(color, 1.28) : "#dfe5ea";
    box(c, -w * 0.25, l / 2 - 10, w * 0.5, 6, 1.2, ac);
    if (kind !== "bus") box(c, -w * 0.25, -l / 2 + s.nose + 8, w * 0.5, 5, 1.2, ac);
    if (known) {
      // 앞유리와 전조등
      const y = -l / 2 + (s.nose ? 4 : 1.4), b = w * (s.nose ? 0.24 : 0.4);
      c.beginPath(); c.moveTo(-b, y + 4.4); c.lineTo(-b * 0.86, y); c.lineTo(b * 0.86, y); c.lineTo(b, y + 4.4); c.closePath(); c.fillStyle = GLASS; c.fill();
      c.fillStyle = "#fff3b0";
      for (const x of [-1, 1]) { c.beginPath(); c.arc(x * w * 0.36, -l / 2 + (s.nose ? s.nose - 2 : 0.9), 1.1, 0, 7); c.fill(); }
    }
  });
}

// 달리는 차마다 프레임마다 물으므로 한 번만 만들어 둠
const calm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const still = () => !!calm && calm.matches;
const dirOk = (d) => d != null && Number.isFinite(d);

function paint(el) {
  const v = el._v, n = boxOf(v.kind), q = Math.min(3, Math.max(2, window.devicePixelRatio || 1)), cv = v.cv;
  if (cv.width !== n * q) { cv.width = cv.height = n * q; cv.style.width = cv.style.height = n + "px"; }
  const c = cv.getContext("2d");
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
  c.setTransform(q, 0, 0, q, (n * q) / 2, (n * q) / 2);
  drawVehicle(c, { kind: v.kind, color: v.color, deg: v.deg, known: v.known });
  el.style.setProperty("--up", halfHeight(v.kind, v.deg).toFixed(1) + "px");
}

/** 말풍선: 상태(출발 대기·막차, 빨강)와 설명(저상 · 차량번호, OO행) */
export function vehicleText(el, b) {
  const v = el._v, key = (b.state || "") + "|" + (b.caption || "");
  if (v.text === key) return;
  v.text = key;
  let t = el.querySelector(".cap");
  if (key === "|") { if (t) t.remove(); return; }
  if (!t) { t = document.createElement("div"); t.className = "cap"; el.appendChild(t); }
  t.textContent = "";
  if (b.state) { const s = document.createElement("strong"); s.textContent = b.state; t.appendChild(s); }
  if (b.caption) { const s = document.createElement("span"); s.textContent = b.caption; t.appendChild(s); }
}

/** 새해 첫날 달리는 차마다 하나씩 (2026-12-31 사용자 "각각 다른 글을": 새해 인사·응원·좋은 글). 앱 VehicleLook.WISHES 와 같은 글 */
export const WISHES = [
  "새해 복 많이 받으세요", "올해도 응원할게요", "당신의 하루가 빛나길", "천천히 가도 괜찮아요", "2027년도 잘 부탁해요", "오늘도 수고했어요",
  "좋은 일이 오고 있어요", "건강이 최고예요", "잘하고 있어요", "웃는 날이 더 많기를", "꿈꾸던 일 이루세요", "당신은 소중한 사람",
  "새 출발을 응원해요", "행복이 곧 도착해요", "걱정은 내려놓고 가요", "작은 걸음도 앞으로", "가족 모두 건강하세요", "포기하지 않은 당신, 멋져요",
  "따뜻한 한 해 되세요", "오늘이 가장 좋은 날", "하는 일마다 술술", "당신 편이 여기 있어요", "늦어도 꽃은 피어요", "올해는 더 행복하기",
  "안전하게 모실게요", "힘내요, 할 수 있어요", "고마운 마음 전해요", "쉬어 가도 좋아요", "소원 꼭 이루세요", "내일은 더 좋을 거예요",
  "함께라서 든든해요", "새해엔 좋은 소식만", "당신의 길을 믿어요", "웃으면 복이 와요", "지금 그대로 충분해요", "시작이 반이에요",
  "행운이 함께 타요", "오늘도 좋은 여행을", "마음까지 따뜻하게", "2027년, 당신의 해",
];
const wishOf = new Map();
/** 차 [id] 의 글: 처음 본 차례대로 나눠 줘서 서로 다르고, 같은 차는 지도를 움직여도 그대로 */
export function wish(id) {
  if (!wishOf.has(id)) wishOf.set(id, wishOf.size % WISHES.length);
  return WISHES[wishOf.get(id)];
}
/** 지도 점 d ({color, bus3d}) → 차량 요소. 가운데가 점 자리 */
export function vehicleEl(d) {
  const b = d.bus3d, el = document.createElement("div"), kind = kindOf(b), cv = document.createElement("canvas");
  el.className = "mveh " + kind + (b.faint ? " faint" : "");
  el.style.setProperty("--c", d.color);
  if (Date.now() < NEW_YEAR[1]) el.dataset.wish = wish(d.id);
  el._v = { kind, color: d.color, cv, deg: dirOk(b.dir) ? norm360(b.dir) : 0, known: dirOk(b.dir), aim: null, raf: 0, text: "|" };
  el.appendChild(cv);
  if (b.no) { const n = document.createElement("b"); n.textContent = b.no; if (kind === "bus" && isSign(b.no)) n.className = "sign"; el.appendChild(n); }
  vehicleText(el, b);
  paint(el);
  return el;
}

/** 진행 방향을 deg 로: 가까운 쪽으로 부드럽게 돎. 방향을 모르면 지금 그대로 둠 */
export function steer(el, deg) {
  const v = el && el._v;
  if (!v || !dirOk(deg)) return;
  deg = norm360(deg);
  if (!v.known || still() || document.hidden) {
    // 돌던 중이면 그 움직임을 멈춤: 남은 프레임이 나중에 돌면서 북쪽을 보게 됐음
    if (v.raf) { cancelAnimationFrame(v.raf); v.raf = 0; }
    v.aim = null;
    if (v.known && Math.abs(turnBy(v.deg, deg)) < 1) return;
    v.known = true; v.deg = deg; paint(el);
    return;
  }
  v.aim = deg;
  if (v.raf || Math.abs(turnBy(v.deg, deg)) < 2) return;
  let last = performance.now();
  const step = (t) => {
    v.raf = 0;
    if (!el.isConnected || v.aim == null) return;
    const gap = turnBy(v.deg, v.aim), k = 1 - Math.exp(-Math.min(100, Math.max(0, t - last)) / 140);
    last = t;
    v.deg = Math.abs(gap) < 1 ? v.aim : norm360(v.deg + gap * k);
    paint(el);
    if (v.deg !== v.aim) v.raf = requestAnimationFrame(step);
  };
  v.raf = requestAnimationFrame(step);
}

/** 지금 자리에서 다음 자리로 가는 방향 (도). 너무 가까우면 null */
export function headingOf(a, b, minM = 1) {
  const y = (b[0] - a[0]) * 110540, x = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(x, y) < minM ? null : norm360((Math.atan2(x, y) * 180) / Math.PI);
}
/** 움직이는 방향 [move] 를 믿을지: 자료의 방향 [told] 과 크게 다르면(위치 바로잡기로 뒤·옆으로 미끄러짐) 자료 쪽 */
export const pickDir = (told, move) => (move == null ? told : dirOk(told) && Math.abs(turnBy(told, move)) > 75 ? told : move);
/** 확대 정도에 따른 크기: 지도를 줄이면 차도 이어서 작아짐 (한 단계에 약 1.2~1.3배, 앱 VehicleLook.scaleAt 와 같은 값) */
const SCALE = [[7, 0.22], [9, 0.3], [11, 0.42], [13, 0.64], [15, 0.95], [17, 1.3], [19, 1.6]];
export function vehicleScale(z) {
  if (!(z > SCALE[0][0])) return SCALE[0][1];
  for (let i = 1; i < SCALE.length; i++) {
    const [z0, k0] = SCALE[i - 1], [z1, k1] = SCALE[i];
    if (z <= z1) return k0 + ((k1 - k0) * (z - z0)) / (z1 - z0);
  }
  return SCALE[SCALE.length - 1][1];
}
/** 새해 인사: 2027년 1월 1일 0시(한국 시각)부터 그날 하루 동안 달리는 차 아래에 (2026-12-31 사용자. 글은 WISHES, 모양은 app.css .map[data-ny]) */
export const NEW_YEAR = [Date.UTC(2026, 11, 31, 15), Date.UTC(2027, 0, 1, 15)];
export const isNewYear = (now = Date.now()) => now >= NEW_YEAR[0] && now < NEW_YEAR[1];
/** 지도 [el] 에 새해 표시를 켜고 끔. 지도를 켜 둔 채 0시가 되어도 그 순간 바뀌게 그때 다시 부름 */
export function newYear(el, now = Date.now()) {
  if (isNewYear(now)) el.dataset.ny = "1"; else delete el.dataset.ny;
  const next = NEW_YEAR.find((t) => t > now);
  clearTimeout(el._ny);
  if (next && next - now < 2 ** 31) el._ny = setTimeout(() => newYear(el), next - now + 20);
}
/** 번호를 숨길지 정하는 묶음 (app.css .map[data-vz]) */
export const zoomBand = (z) => (z < 9.5 ? "far" : z < 12.5 ? "mid" : z < 15 ? "near" : "close");
