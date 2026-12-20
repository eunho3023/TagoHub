// 정보 종류 배지: 지금 보는 숫자·위치가 어떤 자료인지 한 줄로 (2026-12-20, Gemini·ChatGPT 제안 "실시간/추정/시간표/연결 지연 통일")
//  실시간   = 기관이 방금 보내 준 도착·위치 (받은 때를 함께)
//  추정     = 받은 위치에서 계산해 옮겨 그린 자리 (정류장 순번만 오는 지역 등)
//  시간표   = 계획 시각으로 계산한 값 (지연 반영 안 됨)
//  연결 지연 = 새로 받지 못해 전에 받은 값을 보여 주는 중
// (core.js 는 브라우저 전용이라 불러오지 않음: 시험에서도 쓰게)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const KINDS = { live: "실시간", est: "추정 위치", sched: "시간표", late: "연결 지연" };

/** 받은 지 얼마나 됐는지: 방금 / 20초 전 / 3분 전 / 2시간 전 (모르면 "") */
export function agoText(at, now = Date.now()) {
  if (!Number.isFinite(at) || at <= 0) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "방금";
  if (s < 60) return s + "초 전";
  if (s < 3600) return Math.floor(s / 60) + "분 전";
  return Math.floor(s / 3600) + "시간 전";
}

/** 실시간으로 받은 값이 이만큼 지나면 "연결 지연"으로 (초) */
export const STALE_SEC = 120;

/** 실시간으로 받은 때(at)로 종류 정하기: 오래됐으면 연결 지연 */
export const liveKind = (at, now = Date.now()) => (Number.isFinite(at) && (now - at) / 1000 > STALE_SEC ? "late" : "live");

/** 배지 한 개 HTML. at 를 주면 "· 20초 전" 이 붙음 (sched·est 는 시각을 안 붙임) */
export function dataBadge(kind, at = null, now = Date.now()) {
  if (!KINDS[kind]) return "";
  const ago = kind === "live" || kind === "late" ? agoText(at, now) : "";
  return `<span class="dbadge ${kind}">${esc(KINDS[kind])}${ago ? ` · ${esc(ago)}` : ""}</span>`;
}
