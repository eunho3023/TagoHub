// 나의 이동 지도 화면: 달마다 다닌 길을 지도에 겹쳐 보고, 날짜별로 보거나 지움 (mytrips.js, 앱 MyTripsScreen.kt 와 같음)
import { esc, distText } from "./core.js";
import { act, header, icon, note, sectionHead } from "./ui.js";
import { go } from "./nav.js";
import { MapView } from "./map.js";
import { MyTrips, TRIP_COLORS, KIND_NAMES, decodeLine, monthOf, dayOf, addMonth, summary } from "./mytrips.js";

const hm = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`; };
const clock = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 16);
const dayText = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8)}일 (${"일월화수목금토"[new Date(d + "T00:00:00Z").getUTCDay()]})`;
const spent = (t) => (t.real && t.sec ? `${clock(t.at)} ~ ${clock(t.at + t.sec * 1000)} · ${hm(t.sec)}` : `${clock(t.at)} 출발${t.sec ? ` · 약 ${hm(t.sec)}` : ""}`);
const monthText = (ym) => `${ym.slice(0, 4)}년 ${+ym.slice(5)}월`;

/** 고른 기록에서 탄 것마다 타고 내린 곳, 펴 보면 지나는 정류장 */
const rideHtml = (t) => `<div class="list">${t.rides.map((r) => `<div class="row triprow"><span class="grow"><em style="--c:${TRIP_COLORS[r.k] || TRIP_COLORS.BUS}">${esc(r.no || KIND_NAMES[r.k] || "")}</em> <b>${esc(r.a)} → ${esc(r.b)}</b>` +
  (r.s?.length > 2 ? `<details><summary>${r.s.length - 1}정거장${r.m ? ` · ${distText(r.m)}` : ""}</summary><small>${r.s.map(esc).join(" → ")}</small></details>` : r.m ? `<small>${distText(r.m)}</small>` : "") + `</span></div>`).join("")}</div>`;

export function myTripsScreen(root, p, ctx) {
  let month = null, picked = p.id ? +p.id : null, asking = null, fitted = null;
  const all = () => MyTrips.all();
  month = monthOf(all().find((t) => t.id === picked)?.at ?? Date.now());

  function draw() {
    const now = Date.now(), list = all(), here = list.filter((t) => monthOf(t.at) === month), one = here.find((t) => t.id === picked) || null;
    if (!one) picked = null;
    const s = summary(here, now), months = list.map((t) => monthOf(t.at)), more = (n) => months.some((m) => (n < 0 ? m < month : m > month)) || (n > 0 && month < monthOf(now));
    const move = (n) => act(() => { month = addMonth(month, n); picked = null; asking = null; draw(); });
    let html = header("나의 이동 지도", "이 브라우저에만 저장돼요", { back: true }) +
      `<div class="tripmonth"><button class="mini" aria-label="이전 달" ${more(-1) ? move(-1) : "disabled"}>‹</button><b>${monthText(month)}</b><button class="mini" aria-label="다음 달" ${more(1) ? move(1) : "disabled"}>›</button></div>`;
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
    if (one) html += `<div class="tripgo"><button class="pillbtn" ${act(() => { picked = null; draw(); })}>← 이 달 모두 보기</button><span class="grow"></span><button class="pillbtn" ${act(() => go("tripedit", String(one.id)))}>고치기</button></div>` + rideHtml(one);
    else html += byHand;
    if (!here.length) html += note("이 달에 남긴 이동이 없어요.");
    let day = "";
    for (const t of here) {
      const d = dayOf(t.at);
      if (d !== day) { html += (day ? "</div>" : "") + sectionHead(dayText(d)) + `<div class="list">`; day = d; }
      html += `<div class="row triprow${t.id === picked ? " on" : ""}"><button class="grow plain" aria-pressed="${t.id === picked}" ${act(() => { picked = picked === t.id ? null : t.id; asking = null; draw(); })}><b>${esc(t.from)} → ${esc(t.to)}</b>` +
        `<small>${t.at > now ? "예정 · " : ""}${spent(t)} · ${distText(t.m)}${t.hand ? " · 직접 넣음" : t.edited ? " · 고침" : ""}</small>` +
        `<small>${t.rides.map((r) => `<em style="--c:${TRIP_COLORS[r.k] || TRIP_COLORS.BUS}">${esc(r.no || KIND_NAMES[r.k] || "")}</em>`).join(" ")}</small></button>` +
        (asking === t.id ? `<button class="mini on" ${act(() => { MyTrips.remove(t.id); asking = null; draw(); })}>지우기</button><button class="mini" ${act(() => { asking = null; draw(); })}>취소</button>`
          : `<button class="mini" aria-label="${esc(t.from)}에서 ${esc(t.to)} 기록 지우기" ${act(() => { asking = t.id; draw(); })}>✕</button>`) + `</div>`;
    }
    if (day) html += "</div>";
    html += note("고른 경로를 그린 것이라 실제로 간 길이나 걸린 시간과 다를 수 있어요. 도착 시각을 적지 않은 이동은 시간 합계에 들어가지 않아요. 기록은 이 브라우저에만 있고 서버로 보내지 않아요. 최근 300번까지 남고, 브라우저의 사이트 데이터를 지우면 함께 지워져요.") +
      (asking === "all" ? `<div class="favbar"><span class="grow">${list.length}개를 모두 지울까요? 되돌릴 수 없어요</span><button class="mini on" ${act(() => { MyTrips.clear(); asking = null; picked = null; draw(); })}>모두 지우기</button><button class="mini" ${act(() => { asking = null; draw(); })}>취소</button></div>`
        : `<button class="link pad" ${act(() => { asking = "all"; draw(); })}>기록 모두 지우기</button>`);
    root.innerHTML = html;
    ctx.useMap(root.querySelector(".map-slot"));
    const show = one ? [one] : here.filter((t) => t.at <= now);
    const ls = show.flatMap((t) => t.lines.map((l) => ({ pts: decodeLine(l.p), color: TRIP_COLORS[l.k] || TRIP_COLORS.BUS, width: l.k === "WALKING" ? 4 : one ? 6 : 5, dash: l.k === "WALKING" }))).filter((l) => l.pts.length >= 2);
    MapView.lines(ls);
    const ends = one && ls.length ? [["from", ls[0].pts[0], "#2E9E5B", "출발"], ["to", ls[ls.length - 1].pts.at(-1), "#D7262E", "도착"]] : [];
    MapView.dots(ends.map(([id, at, color, label]) => ({ id, lat: at[0], lng: at[1], color, ring: "#fff", r: 7, label })));
    // 지우기를 묻는 것처럼 보는 것이 그대로면 손으로 옮긴 지도를 되돌리지 않음
    const key = month + "|" + show.map((t) => t.id).join(",");
    if (ls.length && key !== fitted) MapView.fit(ls.flatMap((l) => l.pts));
    fitted = key;
  }
  draw();
  const other = (e) => { if (e.key === "tagohub.myTrips") draw(); };
  window.addEventListener("storage", other);
  return () => window.removeEventListener("storage", other);
}
