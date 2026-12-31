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

/** 말풍선: 노선 번호(차가 작을 때만, app.css .map[data-tag]), 상태(출발 대기·막차, 빨강)와 설명(저상 · 차량번호, OO행) */
export function vehicleText(el, b) {
  const v = el._v, bare = !b.state && !b.caption, key = (b.state || "") + "|" + (b.caption || "") + "|" + (b.tag || "");
  if (v.text === key) return;
  v.text = key;
  let t = el.querySelector(".cap");
  if (bare && !b.no) { if (t) t.remove(); return; }
  if (!t) { t = document.createElement("div"); t.className = "cap"; el.appendChild(t); }
  t.textContent = "";
  t.className = (bare ? "cap solo" : "cap") + (b.tag ? " " + b.tag : "");
  if (b.no) { const n = document.createElement("em"); n.textContent = b.no; t.appendChild(n); }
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
export function wish(id, texts = WISHES) {
  if (!wishOf.has(id)) wishOf.set(id, wishOf.size);
  return texts[wishOf.get(id) % texts.length];
}
/** 새해 인사: 2027년 1월 1일 0시(한국 시각)부터 그날 하루 (2026-12-31 사용자). 앱 VehiclePhrases.NEW_YEAR 와 같음 */
export const NEW_YEAR_PHRASE = { id: 0, start: Date.UTC(2026, 11, 31, 15), end: Date.UTC(2027, 0, 1, 15), target: "all", texts: WISHES };
let plans = [NEW_YEAR_PHRASE];
/** 예약 대상 "car:<열쇠,열쇠…>#<이름>" → {keys, name}. 고른 차가 아니면 null */
export function carTarget(target) {
  const m = /^car:([^#]+)#(.+)$/.exec(target || "");
  return m ? { keys: m[1].split(","), name: m[2] } : null;
}
// 차 하나를 가리키는 열쇠 {keys, name}: 지도·노선 화면, 웹·앱에서 같은 차는 같은 열쇠 (앱 VehiclePhrases 의 busCar 등과 같게). 차를 가릴 수 없으면 null
const plain = (v) => String(v ?? "").replace(/[\s#|<>]+/g, "");
const trainNo = (v) => plain(v).replace(/^0+(?=.)/, "");
const carOf = (keys, name) => ({ keys, name: name.replace(/[#<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) });
/**
 * 버스: 번호판(노선을 바꿔 달려도 그 차)과 "노선 id 숫자|끝 4자리".
 * 초정밀 자료(지도)는 번호판 대신 내부 번호(324031265)를 주고 끝 4자리만 번호판(전남70아1265)과 같아, 노선 화면과 이어지게 둘 다 넣음
 */
export function busCar(routeId, no, vehicleNo) {
  const v = plain(vehicleNo), n = plain(no), id = String(routeId ?? "").replace(/\D/g, "");
  if (!v || v === "undefined" || v === "null") return null;
  return carOf([...(/[가-힣]\d{4}$/.test(v) ? ["bus|" + v] : []), id ? `bus|${id}|${v.slice(-4)}` : `bus|${n}|${v}`], `${n && n !== "버스" ? n + "번 " : ""}버스 ${v}`);
}
/** 지하철: 노선(1002, BS:1)과 열차 번호 */
export const metroCar = (line, no, name) => (plain(no) ? carOf([`metro|${plain(line)}|${trainNo(no)}`], `${name} ${plain(no)} 열차`) : null);
/** 기차: 열차 번호. 붙어 가는 열차는 어느 번호로 골랐어도 */
export const railCar = (nos, kind) => { const l = nos.map(trainNo).filter(Boolean); return l.length ? carOf(l.map((n) => "rail|" + n), `${kind} ${l.join("·")}`) : null; };
/** 고속·시외버스: 떠나는 곳·가는 곳 정류장 번호와 떠나는·닿는 분 (들르는 곳만 다른 편이 있어 닿는 분까지) */
export const coachCar = (from, to, dep, arr, name) => carOf([`coach|${from}|${to}|${dep}|${arr}`], name);
const maps = new Set();
/** 관리자가 예약한 문구 (서버 /w/phrases, phrases.js 가 받음). 켜 둔 지도에도 바로 */
export function setPhrases(list) {
  const got = (Array.isArray(list) ? list : []).filter((p) => p && p.id > 0 && p.start < p.end && Array.isArray(p.texts) && p.texts.length);
  // 관리자가 처음부터 들어 있는 글을 지웠으면(off) 뺌
  plans = [...(got.some((p) => p.target === "off") ? [] : [NEW_YEAR_PHRASE]), ...got.filter((p) => p.target !== "off").map((p) => ({ ...p, cars: carTarget(p.target)?.keys }))];
  for (const el of maps) phraseTick(el);
}
/** 지금 [kind](bus·metro·rail) 차에 나올 예약: 그 차([keys])를 고른 것 먼저, 그다음 관리자 것, 겹치면 늦게 시작한 것. 없으면 null */
export function phraseNow(kind, now = Date.now(), keys = []) {
  const rank = (p) => (p.cars ? 2 : p.id ? 1 : 0);
  let best = null;
  for (const p of plans) {
    if (now < p.start || now >= p.end || (p.cars ? !p.cars.some((k) => keys.includes(k)) : p.target !== "all" && p.target !== kind)) continue;
    if (!best || (rank(p) - rank(best) || p.start - best.start || p.id - best.id) > 0) best = p;
  }
  return best;
}
/** 옮겨 쓰는 그림의 차가 달라졌으면 (중련이 붙거나 갈라짐) 글도 다시 */
export function vehicleCar(el, car) {
  const v = el._v;
  if ((v.car?.keys || []).join() === (car?.keys || []).join()) return;
  v.car = car; say(el, Date.now());
}
function say(el, now) {
  const p = phraseNow(el._v.kind, now, el._v.car?.keys), t = p ? wish(el._v.id, p.texts) : "";
  if (t) { if (el.dataset.wish !== t) el.dataset.wish = t; } else delete el.dataset.wish;
}
/** 지도 [el] 의 차마다 지금 나올 글을 맞추고, 다음에 바뀔 시각에 다시. 지도를 켜 둔 채 그때가 되어도 그 순간 바뀜 */
export function phraseTick(el, now = Date.now()) {
  maps.add(el);
  for (const v of el.querySelectorAll(".mveh")) if (v._v) say(v, now);
  const next = Math.min(...plans.flatMap((p) => [p.start, p.end]).filter((t) => t > now));
  clearTimeout(el._phraseT);
  if (next - now < 2 ** 31) el._phraseT = setTimeout(() => phraseTick(el), next - now + 20);
}
/** 지도 점 d ({color, bus3d}) → 차량 요소. 가운데가 점 자리 */
export function vehicleEl(d) {
  const b = d.bus3d, el = document.createElement("div"), kind = kindOf(b), cv = document.createElement("canvas");
  el.className = "mveh " + kind + (b.faint ? " faint" : "");
  el.style.setProperty("--c", d.color);
  el._v = { id: d.id, car: d.car, kind, color: d.color, cv, deg: dirOk(b.dir) ? norm360(b.dir) : 0, known: dirOk(b.dir), aim: null, raf: 0, text: null };
  el.appendChild(cv);
  if (b.no) { const n = document.createElement("b"); n.textContent = b.no; if (kind === "bus" && isSign(b.no)) n.className = "sign"; el.appendChild(n); }
  vehicleText(el, b);
  say(el, Date.now());
  paint(el);
  return el;
}

/** 이보다 작은 각도는 돌리지 않음(도) · 가장 빨리 도는 빠르기(1초에 몇 도): 사거리에서 차가 휙 돌지 않고 1도씩 이어서 꺾임 (2026-12-31 사용자) */
export const TURN_MIN = 0.5, TURN_MAX = 150;
/** [ms] 뒤의 각도: 많이 남으면 고른 빠르기로, 다 와서는 천천히. 앱 VehicleLook.ease 와 같음 */
export function turnStep(deg, aim, ms) {
  const gap = turnBy(deg, aim), dt = Math.min(100, Math.max(0, ms));
  if (Math.abs(gap) < TURN_MIN) return aim;
  const by = Math.min(Math.abs(gap) * (1 - Math.exp(-dt / 160)), (TURN_MAX * dt) / 1000);
  return norm360(deg + Math.sign(gap) * by);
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
    if (v.known && Math.abs(turnBy(v.deg, deg)) < TURN_MIN) return;
    v.known = true; v.deg = deg; paint(el);
    return;
  }
  v.aim = deg;
  if (v.raf || Math.abs(turnBy(v.deg, deg)) < TURN_MIN) return;
  let last = performance.now();
  const step = (t) => {
    v.raf = 0;
    if (!el.isConnected || v.aim == null) return;
    v.deg = turnStep(v.deg, v.aim, t - last);
    last = t;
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
/**
 * 확대 정도에 따른 크기: 지도를 줄이면 차도 이어서 작아짐. 차 너비가 그 축척의 큰길 너비를 넘지 않게
 * (2026-12-31 사용자 "버스 도로에 맞게 줄여줘": 줌 15에서 차가 길의 두 배였음). 앱 VehicleLook.scaleAt 와 같은 값
 */
const SCALE = [[7, 0.22], [9, 0.27], [11, 0.33], [13, 0.4], [15, 0.48], [16, 0.58], [17, 0.76], [18, 1.05], [19, 1.4]];
export function vehicleScale(z) {
  if (!(z > SCALE[0][0])) return SCALE[0][1];
  for (let i = 1; i < SCALE.length; i++) {
    const [z0, k0] = SCALE[i - 1], [z1, k1] = SCALE[i];
    if (z <= z1) return k0 + ((k1 - k0) * (z - z0)) / (z1 - z0);
  }
  return SCALE[SCALE.length - 1][1];
}
/** 이 축척보다 멀면 차가 작아 지붕에 번호를 못 씀: 번호를 차 위 말풍선에 (app.css .map[data-tag]) */
export const TAG_ZOOM = 17.6;
/** 번호를 숨길지 정하는 묶음 (app.css .map[data-vz]) */
export const zoomBand = (z) => (z < 9.5 ? "far" : z < 12.5 ? "mid" : z < 15 ? "near" : "close");
