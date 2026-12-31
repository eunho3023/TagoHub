// 나의 이동 지도 화면: 달마다 또는 1년치 다닌 길을 지도에 겹쳐 보고, 날짜별로 보거나 지움 (mytrips.js, 앱 MyTripsScreen.kt 와 같음)
import { esc, distText } from "./core.js";
import { act, header, icon, note, sectionHead } from "./ui.js";
import { go } from "./nav.js";
import { MapView } from "./map.js";
import { MyTrips, TRIP_COLORS, KIND_NAMES, decodeLine, monthOf, dayOf, addMonth, summary, transferText, rideDots, yearEnd, uniqueLines } from "./mytrips.js";
import { timeline, usage, sameWay, heat, HEAT, replayPath, replayMs, progress, percent, untried, sameId } from "./tripstats.js";

const hm = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`; };
const clock = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 16);
const dayText = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8)}일 (${"일월화수목금토"[new Date(d + "T00:00:00Z").getUTCDay()]})`;
const spent = (t) => (t.real && t.sec ? `${clock(t.at)} ~ ${clock(t.at + t.sec * 1000)} · ${hm(t.sec)}` : `${clock(t.at)} 출발${t.sec ? ` · 약 ${hm(t.sec)}` : ""}`);
const monthText = (ym) => `${ym.slice(0, 4)}년 ${+ym.slice(5)}월`;

const chip = (k, no) => `<em style="--c:${TRIP_COLORS[k] || TRIP_COLORS.BUS}">${esc(no || KIND_NAMES[k] || "")}</em>`;
/** 시간 차례 */
const WHAT = { go: "출발", on: "승차", off: "하차", end: "도착" };
const timeHtml = (t) => `<ol class="triptime">${timeline(t).map((x) => `<li><time>${x.at ? clock(x.at) : "–"}</time><span>${x.what === "on" ? chip(x.k, x.no) + " " : ""}${esc(x.name)} ${WHAT[x.what]}${x.at && !x.sure ? " <small>예상</small>" : ""}</span></li>`).join("")}</ol>`;
/** 같은 곳을 오간 다른 이동과 견줌 */
function sameHtml(list, t) {
  const s = sameWay(list, t);
  if (!s) return "";
  return sectionHead(`같은 구간 ${s.n}번 비교`) + `<div class="list">${s.ways.map((w) => `<div class="row triprow${w.mine ? " on" : ""}"><span class="grow">${w.nos.map((x) => chip(x.k, x.no)).join(" → ")}<small>${w.n}번 · 평균 ${hm(w.avg)}${w.n > 1 ? ` · 가장 빠름 ${hm(w.best)}` : ""}</small></span></div>`).join("")}</div>` +
    note(s.real === s.n ? "직접 적은 도착 시각으로 견줬어요." : s.real ? `${s.n}번 가운데 ${s.real}번만 실제 도착 시각이 있고, 나머지는 길찾기의 예상 시간이에요.` : "길찾기의 예상 시간으로 견줬어요. 고치기에서 도착 시각을 적으면 실제로 걸린 시간으로 견줘요.");
}
/** 이 기간의 결산과 도감 */
function bookHtml(list, now, whole) {
  const u = usage(list, now);
  if (!u.n) return "";
  const line = (l, v) => `<div class="row"><span class="grow">${l}</span><b>${v}</b></div>`, r = u.routes[0], s = u.stops[0];
  const many = (l, f) => `<div class="list">${l.slice(0, 100).map(f).join("")}</div>${l.length > 100 ? note(`많은 차례로 100개까지 보여요 (모두 ${l.length}개)`) : ""}`;
  return `<details class="tripbook"><summary>결산</summary><div class="list">${line("다닌 날", u.days + "일")}${line("환승", u.transfers + "번")}${r ? line("가장 많이 탄 노선", `${esc(r.no || KIND_NAMES[r.k])} · ${r.n}번`) : ""}${s ? line("가장 많이 들른 곳", `${esc(s.name)} · ${s.n}번`) : ""}${whole && u.month ? line("가장 많이 다닌 달", `${monthText(u.month.name)} · ${u.month.n}번`) : ""}</div></details>` +
    `<details class="tripbook"><summary>탄 노선 ${u.routes.length}개</summary>${many(u.routes, (x) => `<div class="row triprow"><span class="grow">${chip(x.k, x.no)}<small>${x.n}번 · ${distText(x.m)} · 마지막 ${dayText(dayOf(x.last))}</small></span></div>`)}</details>` +
    `<details class="tripbook"><summary>타고 내린 정류장·역 ${u.stops.length}곳</summary>${many(u.stops, (x) => `<div class="row triprow"><span class="grow"><b>${esc(x.name)}</b><small>${KIND_NAMES[x.k] || ""} · ${x.n}번 · 마지막 ${dayText(dayOf(x.last))}</small></span></div>`)}</details>`;
}

/** 완주율과 안 타 본 노선에 쓸 노선 자료. 자료 파일만 읽고 서버에 노선을 묻지 않음 */
const TOP_STOPS = 5;
async function loadProgress(list, now) {
  const [B, L] = await Promise.all([import("./busdata.js"), import("./ridelines.js")]);
  const rides = list.filter((t) => t.at <= now).flatMap((t) => t.rides), routes = new Map(), want = new Map(rides.filter((r) => r.k === "BUS" && r.id).map((r) => [sameId(r.id), r.city]));
  let bad = 0, metro = [];
  await Promise.all([...want].map(async ([id, city]) => { const r = await B.knownRoute(id, city).catch(() => { bad++; return false; }); if (r === false || r?.stops?.length > 1) routes.set(id, r); }));
  const sub = rides.some((r) => r.k === "SUBWAY");
  if (sub) metro = await L.rideLines().catch(() => { bad++; return null; });
  if (bad && bad === want.size + (sub ? 1 : 0)) throw new Error("노선 자료 없음");
  const p = progress(list, routes, (no) => (metro ? L.lineByName(metro, no) : false), now);
  const at = await Promise.all(p.stops.slice(0, TOP_STOPS).map(async (s) => {
    const l = (await Promise.all(s.at.map((x) => B.knownStopRoutes(x.id, x.lat, x.lng).catch(() => [])))).flat();
    return { name: s.name, ...untried(list, l, now), hidden: l.some((x) => !x.no) };
  }));
  return { ...p, bad, at: at.filter((s) => s.all) };
}
function progressHtml(p) {
  const rows = p.rows.slice(0, 100);
  return sectionHead("노선 완주율") + (rows.length ? `<div class="list">${rows.map((x) => { const c = percent(x);
    return `<div class="row triprow"><span class="grow">${chip(x.k, x.no)}${x.from ? `<small>${esc(x.from)} ↔ ${esc(x.to)}</small>` : ""}<span class="tripbar" style="--c:${TRIP_COLORS[x.k]};--w:${c}%" aria-hidden="true"></span><small>${x.k === "SUBWAY" ? "역" : "정류장"} ${x.all}곳 가운데 ${x.got}곳 지남</small></span><b>${c === 100 ? "완주" : c + "%"}</b></div>`; }).join("")}</div>` : "") +
    (p.bad ? note(`노선 ${p.bad}개는 자료를 받지 못해 빠졌어요. 접었다가 다시 펴 주세요.`) : "") +
    note((rows.length ? "지금까지 남긴 모든 이동으로 셌어요. 왕복 노선은 가는 길과 오는 길을 모두 지나야 100%예요." : "완주율을 셀 수 있는 이동이 아직 없어요.") + (p.rows.length > 100 ? ` 많이 지난 차례로 100개까지 보여요 (모두 ${p.rows.length}개).` : "") +
      (p.unknown.length ? ` 정류장 목록이 없거나 노선이 바뀌어 셀 수 없는 노선: ${p.unknown.slice(0, 20).map(esc).join(", ")}${p.unknown.length > 20 ? ` 외 ${p.unknown.length - 20}개` : ""}. 경기 버스는 이 브라우저에서 노선 화면을 연 적이 있어야 셀 수 있어요.` : "")) +
    (p.at.length ? sectionHead("안 타 본 노선") + `<div class="list">${p.at.map((s) => `<div class="row triprow"><span class="grow"><b>${esc(s.name)}</b><small>${s.left.length ? `서는 노선 ${s.all}개 가운데 ${s.left.length}개를 안 타 봤어요` : `서는 노선 ${s.all}개를 모두 타 봤어요`}${s.hidden ? " (번호를 모르는 경기 노선은 뺌)" : ""}</small>${s.left.length ? `<small class="tripnos">${s.left.slice(0, 40).map((n) => `<i>${esc(n)}</i>`).join(" ")}${s.left.length > 40 ? ` 외 ${s.left.length - 40}개` : ""}</small>` : ""}</span></div>`).join("")}</div>` +
      note(`자주 타고 내린 정류장 ${p.at.length}곳에 서는 버스예요. 지금은 다니지 않는 노선이 섞여 있을 수 있어요.`) : "");
}

/** 고른 기록에서 탄 것마다 타고 내린 곳, 펴 보면 지나는 정류장 */
const rideHtml = (t) => `<div class="list">${t.v?.length > 2 ? `<div class="turn">경유 ${t.v.slice(1, -1).map((x) => esc(x[0])).join(", ")}</div>` : ""}${t.rides.map((r, i) => `${i ? `<div class="turn">${esc(transferText(t.rides[i - 1], r))}</div>` : ""}<div class="row triprow"><span class="grow"><em style="--c:${TRIP_COLORS[r.k] || TRIP_COLORS.BUS}">${esc(r.no || KIND_NAMES[r.k] || "")}</em> <b>${esc(r.a)} → ${esc(r.b)}</b>` +
  (r.s?.length > 2 ? `<details><summary>${r.s.length - 1}정거장${r.m ? ` · ${distText(r.m)}` : ""}</summary><small>${r.s.map(esc).join(" → ")}</small></details>` : r.m ? `<small>${distText(r.m)}</small>` : "") + `</span></div>`).join("")}</div>`;

export function myTripsScreen(root, p, ctx) {
  let month = null, picked = p.id ? +p.id : null, asking = null, fitted = null, year = null, hot = false, play = null, raf = 0, shown = "", prog = null, alive = true;   // prog: 완주율 {of: 센 기록, state: "wait" | "bad" | 결과}
     // year: 1년 보기의 마지막 달 또는 "all"(전체), hot: 많이 다닌 길 색, play: 재생하는 이동들
  const all = () => MyTrips.all();
  month = monthOf(all().find((t) => t.id === picked)?.at ?? Date.now());

  function draw() {
    const now = Date.now(), list = all(), whole = year === "all", from = whole ? "" : year ? addMonth(year, -11) : month, till = whole ? "9999" : year || month;
    const here = list.filter((t) => { const m = monthOf(t.at); return m >= from && m <= till && (!year || t.at <= now); }), one = (!year && here.find((t) => t.id === picked)) || null;
    if (!one) picked = null;
    const s = summary(here, now), months = list.map((t) => monthOf(t.at)), more = (n) => months.some((m) => (n < 0 ? m < from : !year && m > month)) || (n > 0 && till < monthOf(now));
    const move = (n) => act(() => { stop(); if (year) year = addMonth(year, n * 12); else month = addMonth(month, n); picked = null; asking = null; draw(); });
    let html = header("나의 이동 지도", "이 브라우저에만 저장돼요", { back: true }) +
      (list.length ? `<div class="segs">${[["month", "달마다"], ["year", "1년"], ["all", "전체"]].map(([y, l]) => { const on = (whole ? "all" : year ? "year" : "month") === y;
        return `<button class="${on ? "on" : ""}" aria-pressed="${on}" ${act(() => { if (on) return; if (year && !whole) month = year; year = y === "all" ? "all" : y === "year" ? yearEnd(month, monthOf(Date.now())) : null; picked = null; asking = null; stop(); draw(); })}>${l}</button>`; }).join("")}</div>` : "") +
      (whole ? "" :
      `<div class="tripmonth${year ? " wide" : ""}"><button class="mini" aria-label="${year ? "앞의 1년" : "이전 달"}" ${more(-1) ? move(-1) : "disabled"}>‹</button><b>${year ? `${monthText(from)} ~ ${monthText(year)}` : monthText(month)}</b><button class="mini" aria-label="${year ? "다음 1년" : "다음 달"}" ${more(1) ? move(1) : "disabled"}>›</button></div>`);
    const byHand = `<button class="pillbtn tripadd" ${act(() => go("tripedit"))}>＋ 직접 넣기</button>`;
    if (!list.length) {
      // 넓은 화면은 지도가 옆에 따로 있어 지운 길이 남아 보이지 않게
      if (fitted != null) { MapView.lines([]); MapView.dots([]); fitted = null; }
      root.innerHTML = html + note("아직 남긴 이동이 없어요. 길찾기에서 대중교통 경로를 고르고 「이 경로로 이동」을 누르면 여기에 모여요. 다녀온 이동을 직접 넣을 수도 있어요.") + `<button class="btn searchgo" ${act(() => go("navi"))}>길찾기로 가기</button>` + byHand;
      return;
    }
    const kinds = Object.entries(s.kinds).filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]);
    html += `<div class="tripstat"><span><b>${s.count}번</b><small>이동</small></span><span><b>${distText(s.m)}</b><small>거리</small></span><span><b>${s.sec ? hm(s.sec) : "–"}</b><small>시간</small></span></div>` +
      (kinds.length ? `<p class="tripkinds">${kinds.map(([k, m]) => `<i style="--c:${TRIP_COLORS[k]}"></i>${KIND_NAMES[k]} ${distText(m)}`).join(" ")}</p>` : "") +
      `<div class="map-slot"></div>`;
    if (one) html += `<div class="tripgo"><button class="pillbtn" ${act(() => { picked = null; stop(); draw(); })}>← 이 달 모두 보기</button><span class="grow"></span>${one.lines.length ? playBtn([one], "재생") : ""}<button class="pillbtn" ${act(() => go("tripedit", String(one.id)))}>고치기</button></div>` + timeHtml(one) + rideHtml(one) + sameHtml(list, one);
    else html += `<div class="tripgo"><button class="pillbtn" aria-pressed="${hot}" ${act(() => { hot = !hot; stop(); draw(); })}>${hot ? "교통수단 색으로 보기" : "많이 다닌 길 보기"}</button></div>` +
      (hot ? `<p class="tripkinds">${HEAT.map(([, c, l]) => `<i style="--c:${c}"></i>${l}`).join(" ")}</p>` : "") + bookHtml(here, now, !!year) + progHtml(list, now) + byHand;
    if (!here.length) html += note(year ? "이때 남긴 이동이 없어요." : "이 달에 남긴 이동이 없어요.");
    // 1년 보기의 목록은 달마다 한 줄, 누르면 그 달
    if (year && here.length) html += `<div class="list">${[...new Set(here.map((t) => monthOf(t.at)))].map((m) => { const x = summary(here.filter((t) => monthOf(t.at) === m), now);
      return `<button class="row" ${act(() => { year = null; month = m; stop(); draw(); })}><span class="grow"><b>${monthText(m)}</b><small>${x.count}번 · ${distText(x.m)}${x.sec ? ` · ${hm(x.sec)}` : ""}</small></span><span class="muted" aria-hidden="true">›</span></button>`; }).join("")}</div>`;
    let day = "";
    if (!year) for (const t of here) {
      const d = dayOf(t.at);
      if (d !== day) { html += (day ? "</div>" : "") + dayHead(d, here.filter((x) => dayOf(x.at) === d && x.at <= now && x.lines.length).reverse()) + `<div class="list">`; day = d; }
      html += `<div class="row triprow${t.id === picked ? " on" : ""}"><button class="grow plain" aria-pressed="${t.id === picked}" ${act(() => { stop(); picked = picked === t.id ? null : t.id; asking = null; draw(); })}><b>${esc(t.from)} → ${esc(t.to)}</b>` +
        `<small>${t.at > now ? "예정 · " : ""}${spent(t)} · ${distText(t.m)}${t.hand ? " · 직접 넣음" : t.edited ? " · 고침" : ""}</small>` +
        `<small>${t.rides.map((r) => `<em style="--c:${TRIP_COLORS[r.k] || TRIP_COLORS.BUS}">${esc(r.no || KIND_NAMES[r.k] || "")}</em>`).join(" → ")}</small></button>` +
        (asking === t.id ? `<button class="mini on" ${act(() => { stop(); MyTrips.remove(t.id); asking = null; draw(); })}>지우기</button><button class="mini" ${act(() => { asking = null; draw(); })}>취소</button>`
          : `<button class="mini" aria-label="${esc(t.from)}에서 ${esc(t.to)} 기록 지우기" ${act(() => { asking = t.id; draw(); })}>✕</button>`) + `</div>`;
    }
    if (day) html += "</div>";
    html += note("고른 경로를 그린 것이라 실제로 간 길이나 걸린 시간과 다를 수 있어요. 도착 시각을 적지 않은 이동은 시간 합계에 들어가지 않아요. 기록은 이 브라우저에만 있고 서버로 보내지 않아요. 최근 1,000번까지 남고, 브라우저의 사이트 데이터를 지우면 함께 지워져요.") +
      (asking === "all" ? `<div class="favbar"><span class="grow">${list.length}개를 모두 지울까요? 되돌릴 수 없어요</span><button class="mini on" ${act(() => { stop(); MyTrips.clear(); asking = null; picked = null; draw(); })}>모두 지우기</button><button class="mini" ${act(() => { asking = null; draw(); })}>취소</button></div>`
        : `<button class="link pad" ${act(() => { asking = "all"; draw(); })}>기록 모두 지우기</button>`);
    // 재생이 끝나거나 지우기를 물을 때 펴 둔 목록이 접히지 않게
    const view = [year, month, picked].join("|"), opened = view === shown ? [...root.querySelectorAll("details")].map((x) => x.open) : [];
    shown = view;
    root.innerHTML = html;
    root.querySelectorAll("details").forEach((x, i) => { if (opened[i]) x.open = true; });
    ctx.useMap(root.querySelector(".map-slot"));
    const show = play || (one ? [one] : here.filter((t) => t.at <= now));
    if (play && one) fitted = null;
    const ls = !one && !play && hot ? heat(show).map((l) => ({ pts: l.pts, color: l.color, width: 5, casing: false })) : (one ? one.lines : uniqueLines(show)).map((l) => ({ pts: decodeLine(l.p), color: TRIP_COLORS[l.k] || TRIP_COLORS.BUS, width: l.k === "WALKING" ? 4 : one ? 6 : 5, dash: l.k === "WALKING", ...(year ? { casing: false } : {}) })).filter((l) => l.pts.length >= 2);
    MapView.lines(ls);
    if (play) run(); else MapView.dots(one ? rideDots(one) : []);
    // 지우기를 묻는 것처럼 보는 것이 그대로면 손으로 옮긴 지도를 되돌리지 않음
    const key = (year ? "y" + year : month) + "|" + show.map((t) => t.id).join(",");
    if (ls.length && key !== fitted) MapView.fit(ls.flatMap((l) => l.pts));
    fitted = key;
  }
  /** 누를 때만 셈. 기록이 바뀌면 다시 누르게 */
  function progHtml(list, now) {
    const of = list.map((t) => `${t.id}:${t.rides.map((r) => (r.id || r.no) + r.a + r.b).join()}`).join();
    if (prog && prog.of !== of) prog = null;
    if (prog && typeof prog.state === "object") return `<div class="tripgo"><button class="pillbtn" aria-expanded="true" ${act(() => { prog = null; draw(); })}>완주율·안 타 본 노선 접기</button></div>` + progressHtml(prog.state);
    return `<div class="tripgo"><button class="pillbtn" aria-expanded="false" ${prog?.state === "wait" ? "disabled" : act(() => {
      const mine = prog = { of, state: "wait" };
      const done = (s) => { if (prog !== mine || !alive) return; mine.state = s; if (!play) draw(); };
      draw();
      loadProgress(list, now).then(done, () => done("bad"));
    })}>${prog?.state === "wait" ? "세는 중..." : "완주율·안 타 본 노선 보기"}</button></div>` + (prog?.state === "bad" ? note("노선 자료를 받지 못했어요. 잠시 뒤 다시 눌러 주세요.") : "");
  }
  const playBtn = (l, label) => `<button class="pillbtn" ${act(() => { const same = play && play[0].id === l[0].id && play.length === l.length; stop(); if (!same) { play = l; if (picked !== l[0].id || l.length > 1) picked = null; } draw(); if (play) root.querySelector(".map-slot")?.scrollIntoView({ block: "nearest" }); })}>${play && play[0].id === l[0].id && play.length === l.length ? "■ 멈춤" : "▶ " + label}</button>`;
  const dayHead = (d, l) => `<div class="shead"><span role="heading" aria-level="2">${esc(dayText(d))}</span>${l.length > 1 ? playBtn(l, "이 날 재생") : ""}</div>`;
  function stop() { cancelAnimationFrame(raf); raf = 0; play = null; }
  /** 다닌 차례로 점이 길을 따라감. 다시 그려도(지우기를 묻는 등) 처음부터 */
  function run() {
    cancelAnimationFrame(raf);
    const l = play, paths = l.map(replayPath), ms = replayMs(l.length);
    let t0 = null;   // 첫 프레임의 때부터 (누른 때보다 앞설 수 있음)
    const step = (now) => {
      if (play !== l) return;
      t0 ??= now;
      const i = Math.floor((now - t0) / ms), t = l[i];
      if (!t) { stop(); draw(); return; }
      const p = paths[i]?.((now - t0) / ms - i), last = t.rides[t.rides.length - 1];
      MapView.dots(p ? [{ id: "play", lat: p[0], lng: p[1], color: TRIP_COLORS[last?.k] || TRIP_COLORS.BUS, ring: "#fff", r: 9, label: `${clock(t.at)} · ${t.from} → ${t.to}` }] : []);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  draw();
  const other = (e) => { if (e.key === "tagohub.myTrips") { stop(); draw(); } };
  window.addEventListener("storage", other);
  return () => { alive = false; stop(); window.removeEventListener("storage", other); };
}
