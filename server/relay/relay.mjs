#!/usr/bin/env node
/**
 * 타볼까 국내 중계 (2026-11-23부터 집 노트북 Ubuntu 에서 systemd 로 돎. Windows PC 에서도 돌 수 있음: install-relay.ps1)
 *
 * Cloudflare(타볼까 서버) → 공공데이터포털 연결이 자주 매달려서(2026-11-22 잰 것: 10번 중 8번), 국내 기계가 대신 물어 줌.
 * - 127.0.0.1:8792 에서 GET /f?u=<공공데이터포털 주소> 만 받음 (X-Relay-Key 가 맞아야, 호스트는 apis.data.go.kr 만)
 * - 공공데이터포털이 1.2초 안에 답이 없거나 HTTP_ERROR 를 내면 같은 요청을 하나 더 보냄 (최대 3개, askUpstream)
 * - cloudflared 빠른 터널(*.trycloudflare.com)을 열고, 그 주소를 타볼까 POST /w/relay/register 로 알림 (켤 때 + 5분마다)
 * - cloudflared 가 죽으면 다시 띄움. 중계가 꺼지면 타볼까는 예전처럼 바로 물음 (느리지만 됨)
 * - 답이 1KB 넘고 받는 쪽이 gzip 을 받으면 압축해서 보냄 (pack): 상가정보 300곳 한 쪽 371KB → 27KB.
 *   노트북 업로드가 느려 큰 답(상가정보)이 쪽마다 10초 넘게 걸렸음 (2026-12-18)
 * - 환경 변수 CRON_KEY 가 있으면 타볼까 예약 작업(POST /w/cron)도 1분마다 부름 (cronLoop)
 *
 *   node server/relay/relay.mjs        # local.properties 의 RELAY_KEY 사용 (deploy.ps1 이 만들어 둠)
 *   리눅스 노트북: server/relay/linux/README.md (systemd 서비스, 열쇠는 /etc/tagohub-relay.env)
 *
 * 키·주소는 화면에 쓰지 않음 (기록에는 호스트·상태·걸린 시간만)
 */
import http from "node:http";
import { gzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { readFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";

// IPv4 먼저 (2026-12-20): 집 노트북은 IPv6 인터넷이 없는데(로컬 주소만) 주소 조회가 IPv6 를 먼저 줘서 가끔 연결이 실패했음.
// 터널 확인(/health)이 실패하면 멀쩡한 터널을 끄고 새로 열었고, 새 주소 알림(register)도 실패해 타볼까가 닫힌 옛 주소로 물음 →
// 브이월드·공공데이터포털이 바로 묻기로 넘어가 실패 (3시간에 터널 13번 다시 띄움, 알림 14번 실패)
dns.setDefaultResultOrder("ipv4first");
if (typeof net.setDefaultAutoSelectFamily === "function") net.setDefaultAutoSelectFamily(true);

/**
 * 제주 버스정보(bus.jeju.go.kr)는 중간 인증서(Sectigo DV R36)를 빼고 보내서 Node 가 접속을 거절함 (UNABLE_TO_VERIFY_LEAF_SIGNATURE).
 * 브라우저·curl 은 스스로 찾아 채우므로 됐고, 중계만 12월 22일 기록부터 한 번도 성공하지 못했음 (2026-12-25).
 * 인증서 검사는 그대로 두고 빠진 것만 더함: 공개 인증서이고 Node 가 믿는 루트(Sectigo R46)로 서명됨 (시험이 확인), 2036-03-21 까지
 */
export const MISSING_CA = `-----BEGIN CERTIFICATE-----
MIIGTDCCBDSgAwIBAgIQOXpmzCdWNi4NqofKbqvjsTANBgkqhkiG9w0BAQwFADBf
MQswCQYDVQQGEwJHQjEYMBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTYwNAYDVQQD
Ey1TZWN0aWdvIFB1YmxpYyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gUm9vdCBSNDYw
HhcNMjEwMzIyMDAwMDAwWhcNMzYwMzIxMjM1OTU5WjBgMQswCQYDVQQGEwJHQjEY
MBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTcwNQYDVQQDEy5TZWN0aWdvIFB1Ymxp
YyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gQ0EgRFYgUjM2MIIBojANBgkqhkiG9w0B
AQEFAAOCAY8AMIIBigKCAYEAljZf2HIz7+SPUPQCQObZYcrxLTHYdf1ZtMRe7Yeq
RPSwygz16qJ9cAWtWNTcuICc++p8Dct7zNGxCpqmEtqifO7NvuB5dEVexXn9RFFH
12Hm+NtPRQgXIFjx6MSJcNWuVO3XGE57L1mHlcQYj+g4hny90aFh2SCZCDEVkAja
EMMfYPKuCjHuuF+bzHFb/9gV8P9+ekcHENF2nR1efGWSKwnfG5RawlkaQDpRtZTm
M64TIsv/r7cyFO4nSjs1jLdXYdz5q3a4L0NoabZfbdxVb+CUEHfB0bpulZQtH1Rv
38e/lIdP7OTTIlZh6OYL6NhxP8So0/sht/4J9mqIGxRFc0/pC8suja+wcIUna0HB
pXKfXTKpzgis+zmXDL06ASJf5E4A2/m+Hp6b84sfPAwQ766rI65mh50S0Di9E3Pn
2WcaJc+PILsBmYpgtmgWTR9eV9otfKRUBfzHUHcVgarub/XluEpRlTtZudU5xbFN
xx/DgMrXLUAPaI60fZ6wA+PTAgMBAAGjggGBMIIBfTAfBgNVHSMEGDAWgBRWc1hk
lfmSGrASKgRieaFAFYghSTAdBgNVHQ4EFgQUaMASFhgOr872h6YyV6NGUV3LBycw
DgYDVR0PAQH/BAQDAgGGMBIGA1UdEwEB/wQIMAYBAf8CAQAwHQYDVR0lBBYwFAYI
KwYBBQUHAwEGCCsGAQUFBwMCMBsGA1UdIAQUMBIwBgYEVR0gADAIBgZngQwBAgEw
VAYDVR0fBE0wSzBJoEegRYZDaHR0cDovL2NybC5zZWN0aWdvLmNvbS9TZWN0aWdv
UHVibGljU2VydmVyQXV0aGVudGljYXRpb25Sb290UjQ2LmNybDCBhAYIKwYBBQUH
AQEEeDB2ME8GCCsGAQUFBzAChkNodHRwOi8vY3J0LnNlY3RpZ28uY29tL1NlY3Rp
Z29QdWJsaWNTZXJ2ZXJBdXRoZW50aWNhdGlvblJvb3RSNDYucDdjMCMGCCsGAQUF
BzABhhdodHRwOi8vb2NzcC5zZWN0aWdvLmNvbTANBgkqhkiG9w0BAQwFAAOCAgEA
YtOC9Fy+TqECFw40IospI92kLGgoSZGPOSQXMBqmsGWZUQ7rux7cj1du6d9rD6C8
ze1B2eQjkrGkIL/OF1s7vSmgYVafsRoZd/IHUrkoQvX8FZwUsmPu7amgBfaY3g+d
q1x0jNGKb6I6Bzdl6LgMD9qxp+3i7GQOnd9J8LFSietY6Z4jUBzVoOoz8iAU84OF
h2HhAuiPw1ai0VnY38RTI+8kepGWVfGxfBWzwH9uIjeooIeaosVFvE8cmYUB4TSH
5dUyD0jHct2+8ceKEtIoFU/FfHq/mDaVnvcDCZXtIgitdMFQdMZaVehmObyhRdDD
4NQCs0gaI9AAgFj4L9QtkARzhQLNyRf87Kln+YU0lgCGr9HLg3rGO8q+Y4ppLsOd
unQZ6ZxPNGIfOApbPVf5hCe58EZwiWdHIMn9lPP6+F404y8NNugbQixBber+x536
WrZhFZLjEkhp7fFXf9r32rNPfb74X/U90Bdy4lzp3+X1ukh1BuMxA/EEhDoTOS3l
7ABvc7BYSQubQ2490OcdkIzUh3ZwDrakMVrbaTxUM2p24N6dB+ns2zptWCva6jzW
r8IWKIMxzxLPv5Kt3ePKcUdvkBU/smqujSczTzzSjIoR5QqQA6lN1ZRSnuHIWCvh
JEltkYnTAH41QJ6SAWO66GrrUESwN/cgZzL4JLEqz1Y=
-----END CERTIFICATE-----`;
/** 믿는 인증서에 빠진 중간 인증서를 더함. 옛 Node(22.19·24.5 전)는 못 해서 false */
export function addMissingCa(t = tls) {
  if (typeof t.setDefaultCACertificates !== "function") return false;
  t.setDefaultCACertificates([...t.getCACertificates("default"), MISSING_CA]);
  return true;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 8792;
// 타볼까 krrelay.js RELAY_HOSTS 와 같게 (브이월드는 Cloudflare 에서 막힘, 제주 버스정보는 Cloudflare 에서 504 — 2026-11-24)
// 도시교통정보센터(www.utic.go.kr)는 등록한 IP 에서만 답함 → 집 노트북에서 물음 (2026-12-10 돌발정보·도로위험 예보)
export const ALLOWED = new Set(["apis.data.go.kr", "api.vworld.kr", "bus.jeju.go.kr", "www.utic.go.kr"]);
const SERVER = "https://tabolkka.pages.dev";
const UPSTREAM_TIMEOUT_MS = 12000;
// 공공데이터포털이 요청을 절반쯤 7~20초 붙잡다 HTTP_ERROR 로 끝냄 (2026-11-24 잰 것: 국내에서 바로 물어도 도착·위치·정류소·노선 모두,
// 되는 요청은 0.1~0.8초). 그래서 1.2초 안에 답이 없으면 같은 요청을 하나 더(최대 3개) 보내고 먼저 온 좋은 답을 씀
export const HEDGE_MS = 1200, HEDGE_TRIES = 3;
// 도착 정보는 첫 요청 셋 중 둘이 매달려 늘 1.2초를 기다렸다 다시 물었음 (되는 답은 가운데 값 0.33초). 화면에서 바로 기다리는 자료라 더 일찍 (2026-12-23)
export const HEDGE_ARVL_MS = 600;
const hedgeFor = (u) => (/\/ArvlInfoInqireService\//.test(u) ? HEDGE_ARVL_MS : HEDGE_MS);
// resultCode 99: 국토부 서버가 붐벼 "가용한 세션이 존재하지 않습니다. (30/30)" (2026-12-24 아침, 바로 다시 물으면 받아짐)
const FLAKY = /HTTP_ERROR|SERVICETIMEOUT_ERROR|SERVICE_TIMEOUT|resultCode(?:>|"\s*:\s*"?)99\b/;
const BEAT_MS = 5 * 60 * 1000;
// 터널 스스로 확인: 1분마다 바깥 주소로 /health 를 물어 2번 잇달아 안 되면 cloudflared 를 다시 띄움 (새 주소로 다시 알림).
// 2026-11-22 12:3x UTC 에 중계는 살아 있는데 터널만 530(연결 끊김)을 내서, 그동안 타볼까가 느린 바로 묻기로 갔음
const CHECK_MS = 60 * 1000, CHECK_FAILS = 2;
// 리눅스 노트북(server/relay/linux)에서는 systemd 가 RELAY_LOG_DIR·RELAY_KEY 를 줌
const LOG_DIR = process.env.RELAY_LOG_DIR || join(ROOT, "server", "relay", "logs");

function prop(name) {
  const f = join(ROOT, "local.properties");
  if (!existsSync(f)) return "";
  const m = readFileSync(f, "utf-8").match(new RegExp("^\\s*" + name + "\\s*=\\s*(.+?)\\s*$", "m"));
  return m ? m[1] : "";
}

// 시험에서 불러 쓸 때는 기록 파일에 쓰지 않음 (main 이 켬)
let toFile = false;
function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  if (!toFile) return;
  console.log(line);
  try { mkdirSync(LOG_DIR, { recursive: true }); appendFileSync(join(LOG_DIR, new Date().toISOString().slice(0, 10) + ".log"), line + "\n"); } catch { /* 기록 실패는 무시 */ }
}

/** 같은 문자열인지 (시간 차로 값을 알아내지 못하게) */
export function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * 국가교통정보센터 CCTV 목록(openapi.its.go.kr:9443/cctvInfo)만 9443 포트로: Cloudflare 는 9443 을 못 불러서 웹 CCTV 가 집 PC 가 받아 둔
 * 목록의 영상 주소를 썼는데, 주소에 든 시각이 지나면 열리지 않음(2026-12-07 이틀 지난 목록이라 모두 401). 재생 직전에 여기서 새로 받음
 */
export const ITS_CCTV = { host: "openapi.its.go.kr", port: "9443", path: "/cctvInfo" };
/** 국가교통정보센터에서 물어도 되는 길: 웹 CCTV·돌발상황 + 앱이 쓰는 것 (2026-12-24 앱에서 키를 빼고 서버로 물음, proxy.js HOST_PATHS 와 같게) */
export const ITS_PATHS = new Set([ITS_CCTV.path, "/eventInfo", "/disasterInfo", "/vslInfo", "/vmsInfo", "/posIncidentInfo", "/trafficInfo", "/bypassFCastInfo"]);

/** UTIC 신호 개방 데이터(교차로 신호 운영계획)는 http 만 되는 곳이라 이 길만 http 로 (2026-12-10 웹 지도 신호 계획) */
export const UTIC_SIGNAL = { host: "tsihub.utic.go.kr", path: "/tsi/api/PlanCrossRoadInfoService/" };

/** 물어도 되는 주소인지: https + 허락한 호스트 + 기본 포트 (국가교통정보센터 CCTV 목록·돌발상황만 9443, UTIC 신호 계획만 http) */
export function allowedTarget(u) {
  try {
    const t = new URL(u);
    if (t.hostname === UTIC_SIGNAL.host) return t.protocol === "http:" && t.port === "" && t.pathname.startsWith(UTIC_SIGNAL.path) && !t.pathname.includes("..");
    if (t.protocol === "https:" && t.hostname === ITS_CCTV.host) return t.port === ITS_CCTV.port && ITS_PATHS.has(t.pathname);
    return t.protocol === "https:" && ALLOWED.has(t.hostname) && (t.port === "" || t.port === "443");
  } catch {
    return false;
  }
}

/** 기관이 잠깐 탈 난 답인지 (5xx 또는 공공데이터포털 HTTP_ERROR·SERVICETIMEOUT_ERROR) */
export function flaky(status, body) {
  return status >= 500 || FLAKY.test(Buffer.from(body).subarray(0, 3000).toString("latin1"));
}

/**
 * 기관에 묻기: 공공데이터포털이면 [hedgeMs] 안에 좋은 답이 없을 때 같은 요청을 하나 더 보냄 (최대 [tries] 개, 다 합쳐 [totalMs]).
 * 먼저 온 좋은 답을 쓰고 나머지는 끊음. 모두 탈 난 답이면 마지막 답, 답이 하나도 없으면 마지막 오류(시간 넘김은 TimeoutError).
 * 돌려주는 것: {status, type, body, tries}
 */
export function askUpstream(target, headers, fetcher = fetch, { hedgeMs = hedgeFor(target), tries = HEDGE_TRIES, totalMs = UPSTREAM_TIMEOUT_MS } = {}) {
  if (new URL(target).hostname !== "apis.data.go.kr") tries = 1;
  return new Promise((resolve, reject) => {
    const ctrls = [];
    let done = false, started = 0, pending = 0, last = null, lastErr = null, timer = null, cap = null;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(cap);
      ctrls.forEach((c) => { try { c.abort(); } catch { /* 이미 끝남 */ } });
      if (v && typeof v === "object" && "body" in v) v.tries = started;
      fn(v);
    };
    const next = () => {
      if (started < tries) return launch();
      if (pending === 0) return last ? finish(resolve, last) : finish(reject, lastErr || new Error("upstream failed"));
    };
    const launch = () => {
      if (done || started >= tries) return;
      started++;
      pending++;
      const c = new AbortController();
      ctrls.push(c);
      Promise.resolve()
        .then(() => fetcher(target, { headers, signal: c.signal }))
        .then(async (r) => ({ status: r.status, type: r.headers.get("content-type"), body: Buffer.from(await r.arrayBuffer()) }))
        .then((out) => {
          pending--;
          if (done) return;
          if (!flaky(out.status, out.body)) return finish(resolve, out);
          last = out;
          next();
        }, (e) => {
          pending--;
          if (done) return;
          lastErr = e;
          next();
        });
      clearTimeout(timer);
      if (started < tries) timer = setTimeout(launch, hedgeMs);
    };
    cap = setTimeout(() => {
      if (last) return finish(resolve, last);
      const e = new Error("upstream timeout");
      e.name = "TimeoutError";
      finish(reject, e);
    }, totalMs);
    launch();
  });
}

/**
 * 도로 소통: 국가교통정보센터 소통(trafficInfo)은 9443 포트라 Cloudflare 가 못 불러서 여기서 받아 {t, s: {링크 번호: 시속}} 로 줄여 줌.
 * 전국을 한 번에 받으면 39만 줄·76MB 라 노트북 무선(2026-12-22 잰 것 초당 180KB)으로는 150초 안에 못 받아 밤새 실패했음.
 * 그래서 0.5도 칸만 받음 (한 칸 1~5MB, 그 칸 링크가 빠짐없이 옴). 칸마다 2분 저장, 10분까지는 받아 둔 것을 바로 주고 뒤에서 새로 받음.
 * 그보다 오래됐으면 새로 받을 때까지 기다림: 웹·앱은 잰 지 20분 넘은 색을 버려서, 한동안 아무도 안 본 지역은
 * 새 자료가 있는데도 색이 빠지고 「교통정보가 늦어지고 있어요」가 나왔음 (2026-12-23). 새로 못 받았을 때만 30분 안의 것을 줌.
 * 칸 없이 물으면(고속도로 전국) 새로 받지 않고 최근 10분 안에 받은 칸들의 고속도로만 모아 줌 (나머지는 타볼까가 도로공사 검지기로 칠함)
 */
export const ITS_FLOW = { path: "/itsflow", target: "/trafficInfo", keepMs: 2 * 60 * 1000, staleMs: 10 * 60 * 1000, lastMs: 30 * 60 * 1000, timeoutMs: 120000, atOnce: 2 };
const flowTiles = new Map();   // 칸 → { at, out, pending }
let flowBusy = 0;
const flowWait = [];
/** 시험용: 받아 둔 소통을 [ms] 만큼 오래된 것으로 */
export function _ageFlow(ms) { for (const m of flowTiles.values()) if (m.at) m.at -= ms; }
export function _resetFlow() { flowTiles.clear(); roadIds = null; }

/**
 * 국도·지방도 소통 (2026-12-21 사용자 "국도나 지방도 교통상황은 못해?"): 같은 자료에 국도·지방도 링크 속도도 있음 (전국 9만 개 남짓).
 * 어느 링크가 국도·지방도인지는 이름으로 못 가려서, 타볼까가 올려 둔 링크 목록(pipeline/build_road_links.py → ids.tsv, 0.5도 칸마다)을
 * 하루에 한 번 받아 그 링크만 칸별로 모아 둠. /itsflow?tile=칸 은 {t, s: 그 칸 국도·지방도, h: 그 칸 고속도로}
 */
export const ROAD_IDS = { url: SERVER + "/data/files/road_links/ids.tsv", townUrl: SERVER + "/data/files/road_links_city/ids.tsv", keepMs: 24 * 3600 * 1000, retryMs: 10 * 60 * 1000 };
export const TILE_RE = /^\d{3}_\d{2}$/;
let roadIds = null;   // { at, map: Map(링크 → 칸), pending }
/** 시내 도로(시군도) 링크는 칸 앞에 이것을 붙여 따로 모음 (/itsflow?tile=칸&city=1, 2026-12-22) */
export const TOWN = "c";
/** ids.tsv ("칸\t링크,링크,…" 줄들) → Map(링크 → [pre]칸). [map] 을 주면 거기에 더함 */
export function parseRoadIds(text, pre = "", map = new Map()) {
  for (const line of String(text).split("\n")) {
    const [tile, ids] = line.trim().split("\t");
    if (!TILE_RE.test(tile || "") || !ids) continue;
    for (const id of ids.split(",")) if (id) map.set(id, pre + tile);
  }
  return map;
}
/** 링크 목록에 있는 칸들 */
let flowKeysOf = null, flowKeySet = null;
function flowKeys(map) {
  if (flowKeysOf !== map) { flowKeysOf = map; flowKeySet = new Set(map.values()); }
  return flowKeySet;
}
/** 시험용: 링크 목록을 바로 넣음 */
export function _setRoadIds(map) { roadIds = { at: Date.now(), map }; }
/** 링크 목록 (하루 저장, 못 받으면 10분 뒤 다시, 받아 둔 게 있으면 그대로) */
async function loadRoadIds(fetcher = fetch) {
  const now = Date.now();
  if (roadIds && roadIds.map && now - roadIds.at < ROAD_IDS.keepMs) return roadIds.map;
  if (roadIds && roadIds.pending) return roadIds.pending;
  if (roadIds && !roadIds.map && now - roadIds.at < ROAD_IDS.retryMs) return null;
  const old = roadIds && roadIds.map;
  const pending = (async () => {
    try {
      const r = await fetcher(ROAD_IDS.url, { signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const map = parseRoadIds(await r.text());
      if (!map.size) throw new Error("empty");
      // 시내 도로 목록: 못 받아도 국도·지방도는 그대로, 10분 뒤 다시
      const town = await fetcher(ROAD_IDS.townUrl, { signal: AbortSignal.timeout(90000) }).then((q) => (q.ok ? q.text() : "")).catch(() => "");
      const before = map.size;
      parseRoadIds(town, TOWN, map);
      roadIds = { at: map.size > before ? Date.now() : Date.now() - ROAD_IDS.keepMs + ROAD_IDS.retryMs, map };
      log(`국도·지방도 링크 목록 ${map.size}개`);
      return map;
    } catch (e) {
      log(`국도·지방도 링크 목록 받기 실패 ${e.name}`);
      roadIds = { at: Date.now(), map: old || null };
      if (old) roadIds.at = Date.now() - ROAD_IDS.keepMs + ROAD_IDS.retryMs;
      return old || null;
    }
  })();
  roadIds = { ...(roadIds || { at: 0 }), pending };
  return pending;
}

/** "202612251405"(한국 시각) ↔ ms */
const kstTime = (t) => Date.UTC(+t.slice(0, 4), t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(8, 10) - 9, +t.slice(10, 12));
const kstText = (ms) => new Date(ms + 9 * 3600000).toISOString().replace(/\D/g, "").slice(0, 12);

/**
 * trafficInfo JSON 글 → {t, s, r}: s 는 길 이름에 "고속도로"가 든 줄, r 은 [ids](링크 → 칸)에 든 링크를 {칸: {링크: 시속}} 로.
 * 큰 글을 통째로 풀지 않고 한 줄씩 정규식으로. [ids] 가 없으면 r 없음
 */
export function compactItsFlow(text, ids = null, now = Date.now()) {
  const last = kstText(now + 10 * 60000);   // 이보다 미래인 시각은 잘못된 값
  const s = {}, r = {}, got = [];
  let t = null;
  const re = /\{[^{}]*?"roadName"\s*:\s*"([^"]*)"[^{}]*?\}/g;
  for (const m of text.matchAll(re)) {
    const hw = m[1].includes("고속도로");
    if (!hw && !ids) continue;
    const row = m[0];
    const id = /"linkId"\s*:\s*"?(\d+)"?/.exec(row);
    if (!id) continue;
    const tile = hw ? null : ids.get(id[1]);
    if (!hw && !tile) continue;
    const sp = /"speed"\s*:\s*"?([\d.]+)"?/.exec(row);
    if (!sp) continue;
    const v = Math.round(parseFloat(sp[1]));
    const c = /"createdDate"\s*:\s*"?(\d{12})/.exec(row);
    got.push([hw, tile, id[1], v, c ? c[1] : null]);
    if (c && c[1] <= last && (!t || c[1] > t)) t = c[1];   // 가장 새 시각 (한 링크만 멈춰 있어도 칸 전체를 옛 자료로 보지 않게)
  }
  // 가장 새 링크보다 20분 넘게 뒤처진 링크는 뺌: 멈춘 링크의 옛 속도가 지금 색·길찾기 시간에 섞이지 않게 (2026-12-25)
  const from = t && kstText(kstTime(t) - 20 * 60000);
  for (const [hw, tile, id, v, c] of got) {
    if (from && !(c >= from && c <= last)) continue;
    if (hw) s[id] = v; else (r[tile] || (r[tile] = {}))[id] = v;
  }
  return ids ? { t, s, r } : { t, s };
}

/** 소통 주소 [target] 의 범위를 칸 [tile](경도_위도, 0.5도)로 좁힘 */
export function tileTarget(target, tile) {
  const [x, y] = tile.split("_").map(Number);
  const u = new URL(target);
  for (const [k, v] of [["minX", x / 2], ["maxX", (x + 1) / 2], ["minY", y / 2], ["maxY", (y + 1) / 2]]) u.searchParams.set(k, String(v));
  return u.href;
}
/** 한 번에 ITS_FLOW.atOnce 칸까지만 받음 (느린 무선에서 버스 위치 답까지 늦어지지 않게) */
async function flowTurn(job) {
  if (flowBusy >= ITS_FLOW.atOnce) await new Promise((r) => flowWait.push(r)); else flowBusy++;
  try { return await job(); } finally { const next = flowWait.shift(); if (next) next(); else flowBusy--; }
}

function refreshFlow(target, tile, fetcher) {
  const memo = flowTiles.get(tile) || {};
  if (memo.pending) return memo.pending;
  flowTiles.set(tile, memo);
  memo.pending = flowTurn(async () => {
    const t0 = Date.now();
    const r = await fetcher(tileTarget(target, tile), { signal: AbortSignal.timeout(ITS_FLOW.timeoutMs) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const text = await r.text();
    if (!/"items"/.test(text)) throw new Error("bad body");
    const ids = roadIds && roadIds.map;
    const all = compactItsFlow(text, ids);
    memo.out = { t: all.t, s: (all.r && all.r[tile]) || {}, c: (all.r && all.r[TOWN + tile]) || {}, h: all.s, roads: !!ids };
    memo.at = Date.now();
    log(`도로 소통 받음 ${tile} ${Math.round(text.length / 1024)}KB ${memo.at - t0}ms`);
    return memo.out;
  });
  memo.pending.catch((e) => log(`도로 소통 받기 실패 ${tile} ${e.name}`)).finally(() => { delete memo.pending; });
  return memo.pending;
}

/** 칸 하나의 소통 {t, s, h, roads} */
async function itsFlow(target, tile, fetcher, now = Date.now()) {
  const m = flowTiles.get(tile);
  const age = m && m.out ? now - m.at : Infinity;
  if (age < ITS_FLOW.keepMs && (m.out.roads || !(roadIds && roadIds.map))) return m.out;
  const p = refreshFlow(target, tile, fetcher);
  if (age < ITS_FLOW.staleMs) { p.catch(() => {}); return m.out; }
  return age < ITS_FLOW.lastMs ? p.catch(() => m.out) : p;
}
/** 고속도로로 모으는 칸은 받은 지 10분 안 것만: 시각(t)을 하나만 줘서, 오래된 칸이 섞이면 화면이 새 자료로 잘못 앎 (2026-12-22) */
const HIGHWAY_MS = 10 * 60000;
/** 최근 10분 안에 받은 칸들의 고속도로 {t, s} */
export function flowHighways(now = Date.now(), tiles = flowTiles) {
  const got = [...tiles.values()].filter((m) => m.out && now - m.at < HIGHWAY_MS).sort((a, b) => a.at - b.at);
  return { t: got.length ? got[got.length - 1].out.t : null, s: Object.assign({}, ...got.map((m) => m.out.h)) };
}

/** 보낼 답을 gzip 으로 (요청이 gzip 을 받고, 1KB 넘고, 아직 압축 안 된 답만). Cloudflare(타볼까)는 받으면서 자동으로 풂 */
export const PACK_MIN = 1024;
export function pack(acceptEncoding, out) {
  const body = out.body == null ? "" : out.body;
  const size = typeof body === "string" ? Buffer.byteLength(body) : body.length;
  const h = out.headers || {};
  if (size < PACK_MIN || !/\bgzip\b/i.test(String(acceptEncoding || "")) || Object.keys(h).some((k) => k.toLowerCase() === "content-encoding")) return { ...out, packed: null };
  const z = gzipSync(typeof body === "string" ? Buffer.from(body) : body, { level: 6 });
  return { status: out.status, headers: { ...h, "Content-Encoding": "gzip", Vary: "Accept-Encoding" }, body: z, packed: [size, z.length] };
}

/**
 * 버스 위치(TAGO BusLcInfoInqireService) 한 줄로 세우기 (2026-12-24 전국 점검).
 * 포털이 이 자료만 초당 요청 수를 봐서, 한 번 넘기면 60초 동안 모든 노선을 "초당 서비스 요청제한 횟수 초과"(429)로 거절함
 * (중계 기록 12-22~24: 막힌 길이 59.8~60.4초, 막힌 1,133초 동안 받은 것 0개). 브라우저마다 초당 4개로 맞춰도
 * 두세 사람이 같이 보면 넘으므로, 모든 요청이 지나는 여기서 [gapMs] 마다 하나씩만 보냄.
 * - 같은 주소를 묻는 중이면 그 답을 같이 씀
 * - 줄이 [maxWaitMs] 보다 길면 기다리지 않고 busy (타볼까가 13초에 끊기 전에 답하게)
 * - 답이 늦어 겹쳐 묻는 것도 줄을 섬: [hedgeMs] 뒤 한 번만 (예전처럼 1.2초마다 바로 보내면 노선 하나에 2~3번씩 나가 한도를 넘겼음)
 * - 429 를 받으면 1초 쉬고 한 번 더. 또 429 면 처음 거절된 때부터 [blockMs] 동안 묻지 않고 busy
 */
export const PACE = { path: /\/BusLcInfoInqireService\//, gapMs: 300, maxWaitMs: 6000, retryMs: 1000, blockMs: 60000, hedgeMs: 3000, tries: 2 };
const BUSY = { status: 429, type: "text/plain", body: Buffer.from("relay busy"), tries: 0 };
const PER_SECOND = /REQUESTS_PER_SECOND|<returnReasonCode>\s*23\s*</;
export const limited = (status, body) => status === 429 || PER_SECOND.test(Buffer.from(body).subarray(0, 3000).toString("latin1"));
export function pacer({ gapMs, maxWaitMs, retryMs, blockMs } = PACE, { now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let nextAt = 0, blockedUntil = 0;
  const asking = new Map();
  /** 차례를 기다림 → 물어도 되면 true, 줄이 길거나 막혀 있으면 false */
  const turn = async (after = 0) => {
    const t = now(), at = Math.max(t + after, nextAt);
    if (t < blockedUntil || at - t > maxWaitMs) return false;
    nextAt = at + gapMs;
    if (at > t) await wait(at - t);
    return now() >= blockedUntil;
  };
  const run = async (ask) => {
    if (!await turn()) return BUSY;
    let r = await ask(turn);
    if (!limited(r.status, r.body)) return r;
    const from = now();
    if (!await turn(retryMs)) return BUSY;
    r = await ask(turn);
    if (!limited(r.status, r.body)) return r;
    if (now() >= blockedUntil) { blockedUntil = from + blockMs; log(`버스 위치 초당 한도: ${Math.round((blockedUntil - now()) / 1000)}초 쉼`); }
    return BUSY;
  };
  return (key, ask) => {
    if (!asking.has(key)) asking.set(key, run(ask).finally(() => asking.delete(key)));
    return asking.get(key);
  };
}
const positions = pacer();

/** 중계 요청 처리 (시험에서 fetcher·겹쳐 묻기 설정을 바꿔 끼움) */
export async function handle(req, key, fetcher = fetch, hedge = {}) {
  const url = new URL(req.url, "http://relay.local");
  if (url.pathname === "/health") return { status: 200, headers: { "Content-Type": "text/plain" }, body: "ok" };
  if (req.method === "GET" && url.pathname === ITS_FLOW.path) {
    if (!same(req.headers["x-relay-key"], key)) return { status: 403, headers: {}, body: "forbidden" };
    const target = url.searchParams.get("u") || "";
    let ok = false;
    try { const t = new URL(target); ok = t.protocol === "https:" && t.hostname === ITS_CCTV.host && t.port === ITS_CCTV.port && t.pathname === ITS_FLOW.target; } catch { /* 아래 */ }
    const tile = url.searchParams.get("tile");
    if (!ok || (tile != null && !TILE_RE.test(tile))) return { status: 400, headers: {}, body: "bad target" };
    const t0 = Date.now();
    try {
      const headers = { "Content-Type": "application/json; charset=utf-8", "X-Relay-Upstream": "200" };
      if (tile == null) {
        const out = flowHighways(t0);
        log(`고속도로 소통 ${Object.keys(out.s).length}개`);
        return { status: 200, headers, body: JSON.stringify(out) };
      }
      const ids = await loadRoadIds();
      // 도로가 없는 칸(바다 등)은 묻지 않음. 시내 도로만 있는 칸(제주 서쪽 252_67)은 물음 (2026-12-25, 늘 빈 답이었음)
      if (ids && !flowKeys(ids).has(tile) && !flowKeys(ids).has(TOWN + tile)) return { status: 200, headers, body: JSON.stringify({ t: null, s: {}, h: {} }) };
      const out = await itsFlow(target, tile, fetcher);
      log(`국도·지방도 소통 ${tile} ${Object.keys(out.s).length}개 ${Date.now() - t0}ms`);
      return { status: 200, headers: { ...headers, ...(out.roads ? {} : { "X-Relay-Pending": "1" }) }, body: JSON.stringify(url.searchParams.get("city") === "1" ? { t: out.t, s: out.c || {} } : { t: out.t, s: out.s, h: out.h }) };
    } catch (e) {
      log(`도로 소통 실패 ${tile} ${e.name} ${Date.now() - t0}ms`);
      return { status: 502, headers: { "X-Relay-Upstream": "0" }, body: "relay upstream failed" };
    }
  }
  if (req.method !== "GET" || url.pathname !== "/f") return { status: 404, headers: {}, body: "not found" };
  if (!same(req.headers["x-relay-key"], key)) return { status: 403, headers: {}, body: "forbidden" };
  const target = url.searchParams.get("u") || "";
  if (!allowedTarget(target)) return { status: 400, headers: {}, body: "bad target" };
  const t0 = Date.now();
  try {
    const headers = { Accept: req.headers.accept || "*/*", "User-Agent": req.headers["user-agent"] || "TagoHub-relay" };
    const r = !PACE.path.test(new URL(target).pathname) ? await askUpstream(target, headers, fetcher, hedge)
      : await positions(target, (turn) => {
        let n = 0;
        const paced = async (u, i) => {
          if (n++ && !await turn()) throw new Error("줄이 길어 겹쳐 묻지 않음");
          return fetcher(u, i);
        };
        return askUpstream(target, headers, paced, { hedgeMs: PACE.hedgeMs, tries: PACE.tries, ...hedge });
      });
    log(`${new URL(target).pathname.split("/").slice(0, 3).join("/")} ${r.status}${flaky(r.status, r.body) ? " 탈남" : ""} ${Date.now() - t0}ms ${r.tries}번`);
    return { status: r.status, headers: { "Content-Type": r.type || "application/octet-stream", "X-Relay-Upstream": String(r.status), "X-Relay-Tries": String(r.tries) }, body: r.body };
  } catch (e) {
    const slow = e.name === "TimeoutError";
    log(`실패 ${new URL(target).hostname} ${e.name}${e.cause && e.cause.code ? " " + e.cause.code : ""} ${Date.now() - t0}ms`);
    // 중계는 살아 있고 기관이 늦거나 끊김: X-Relay-Upstream 0 (타볼까가 중계를 꺼진 것으로 보지 않게).
    // 502·504 로 보내면 Cloudflare 터널이 제 오류 화면으로 바꿔 머리글이 사라짐 → 중계가 꺼진 것으로 보고 다른 기관까지 30초씩
    // 바로 묻기로 갔음 (2026-12-25). 그래서 424 로 보내고 까닭은 X-Relay-Error 에
    return { status: 424, headers: { "X-Relay-Upstream": "0", "X-Relay-Error": slow ? "timeout" : "connect" }, body: "relay upstream failed" };
  }
}

/** 될 때까지 몇 번 더 (새 터널 주소 알림: 실패하면 5분 뒤 다음 알림까지 타볼까가 닫힌 옛 주소를 씀) */
export async function retry(fn, tries = REGISTER_TRIES, gapMs = REGISTER_GAP_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true;
    if (i < tries - 1) await wait(gapMs);
  }
  return false;
}
export const REGISTER_TRIES = 4, REGISTER_GAP_MS = 15000;

async function register(tunnel, key) {
  try {
    const r = await fetch(SERVER + "/w/relay/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Relay-Key": key },
      body: JSON.stringify({ url: tunnel }),
      signal: AbortSignal.timeout(20000),
    });
    const o = await r.json().catch(() => ({}));
    log(`타볼까에 알림: ${r.status}${o.saved === false ? " · 서버가 주소를 적지 못함: " + o.why : ""}`);
    return r.ok;
  } catch (e) {
    log(`타볼까에 알리지 못함: ${e.name}`);
    return false;
  }
}

/**
 * 타볼까 예약 작업을 1분마다 부름 (CRON_KEY 가 있을 때만: 리눅스 노트북의 /etc/tagohub-relay.env).
 * GitHub Actions 의 5분 예약이 실제로는 6시간에 한 번꼴로만 돌아서(2026-11-23 잰 것) 고장 확인·정류장 시간표 모으기가 멈췄음.
 * 24시간 켜져 있는 노트북이 대신 부름. 한 번 끝나야 다음을 부름 (겹치지 않게), 시작 기준 1분 간격.
 */
export const CRON_MS = 60 * 1000;
export async function cronOnce(cronKey, fetcher = fetch) {
  try {
    const r = await fetcher(SERVER + "/w/cron", { method: "POST", headers: { "X-Cron-Key": cronKey }, signal: AbortSignal.timeout(55000) });
    await r.arrayBuffer().catch(() => null);
    return r.status;
  } catch (e) {
    return e && e.name === "TimeoutError" ? "timeout" : "error";
  }
}
function cronLoop(cronKey) {
  let lastOk = null, runs = 0, bad = 0, hour = new Date().getUTCHours();
  const tick = async () => {
    const t0 = Date.now();
    const st = await cronOnce(cronKey);
    const ok = st === 200;
    runs++;
    if (!ok) bad++;
    // 기록은 바뀔 때와 한 시간에 한 번만 (1분마다 쓰면 너무 많음)
    if (ok !== lastOk) log(ok ? "예약 작업 부름: 200" : `예약 작업 실패: ${st}${st === 403 ? " (CRON_KEY 가 타볼까와 달라요)" : ""}`);
    lastOk = ok;
    const h = new Date().getUTCHours();
    if (h !== hour) { log(`예약 작업 지난 한 시간 ${runs}번 (실패 ${bad})`); runs = 0; bad = 0; hour = h; }
    setTimeout(tick, Math.max(1000, CRON_MS - (Date.now() - t0)));
  };
  setTimeout(tick, 15000);
}

function findCloudflared() {
  const tries = [
    process.env.CLOUDFLARED,
    "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
    "C:\\Program Files\\cloudflared\\cloudflared.exe",
    join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "cloudflared.exe"),
  ].filter(Boolean);
  return tries.find((p) => existsSync(p)) || "cloudflared";
}

/**
 * cloudflared 가 찍는 글에서 터널 주소 찾기: 조각(chunk)을 이어 붙여 봄 → 주소 또는 null.
 * 예전엔 조각마다 따로 찾아서, 주소가 두 조각에 걸쳐 오면 못 알아봤음 → 터널은 열렸는데 타볼까에 알리지 않고
 * 확인도 시작하지 않아 4시간 넘게 중계가 끊겨 있었음 (2026-12-22 03:15~07:30)
 */
export function tunnelFinder() {
  let tail = "";
  return (chunk) => {
    tail = (tail + chunk).slice(-4000);
    // 주소 뒤에 다른 글자(빈칸·줄바꿈·|)가 와야 다 온 것. api.trycloudflare.com 은 오류 글에 나오는 cloudflared 쪽 주소
    const all = [...tail.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com(?=[^a-z0-9.-])/g)].filter((m) => m[1] !== "api");
    return all.length ? all[all.length - 1][0] : null;
  };
}
/**
 * 새 터널 주소가 바깥에서 열릴 때까지 기다림 → 열리면 true, stop() 이 참이거나 시간이 다 되면 false.
 * 2026-12-15 부터 빠른 터널은 연결된 뒤에도 주소가 DNS 에 올라오는 데 4~14분 걸림 (github.com/cloudflare/cloudflared/issues/1835).
 * 예전엔 2분 동안 안 닿으면 새로 띄워서, 그때마다 주소가 바뀌어 끝내 열리지 않았음 (2026-12-23 중계를 다시 켠 뒤).
 * 아직 없는 주소를 이 PC 의 DNS 로 물으면 "없음"이 한동안 기억되므로, resolves 는 담당 서버에 바로 물음
 */
export async function waitOpen(host, { resolves, healthy, stop = () => false, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, stepMs = 10000, maxMs = READY_WAIT_MS }) {
  const from = now();
  let found = false;
  while (!stop() && now() - from < maxMs) {
    found = found || await resolves(host).catch(() => false);
    if (found && await healthy(host).catch(() => false)) return !stop();
    await wait(stepMs);
  }
  return false;
}
/** 주소가 열리기를 기다리는 가장 긴 시간 (2026-12-23 잰 것 19분) */
export const READY_WAIT_MS = 45 * 60 * 1000;

/** trycloudflare.com 을 맡은 DNS 서버에 바로 물어 주소가 있는지 */
async function tunnelResolves(host) {
  const ns = await dns.promises.resolveNs("trycloudflare.com");
  const ips = (await Promise.all(ns.slice(0, 2).map((n) => dns.promises.resolve4(n).catch(() => [])))).flat();
  if (!ips.length) return false;
  const r = new dns.promises.Resolver({ timeout: 4000, tries: 2 });
  r.setServers(ips.slice(0, 3));
  return (await r.resolve4(host)).length > 0;
}

/** 이 안에 터널 주소를 못 받으면 cloudflared 를 다시 띄움 (ms) */
export const OPEN_WAIT_MS = 90000;

function startTunnel(key) {
  let tunnel = null, beat = null, check = null, misses = 0, again = false;
  const healthy = (host) => fetch(`https://${host}/health`, { signal: AbortSignal.timeout(10000) }).then((r) => r.ok, () => false);
  const exe = findCloudflared();
  const child = spawn(exe, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${PORT}`], { windowsHide: true });
  const opening = setTimeout(() => { if (!tunnel) { log("터널 주소를 못 받아 cloudflared 를 다시 띄움"); child.kill(); } }, OPEN_WAIT_MS);
  const onData = (find) => async (buf) => {
    const url = find(buf.toString());
    if (url && url !== tunnel) {
      tunnel = url;
      clearTimeout(opening);
      clearInterval(beat);
      clearInterval(check);
      log("터널 주소 받음 (바깥에서 열리기를 기다림)");
      const from = Date.now(), gone = () => again || tunnel !== url;
      const open = await waitOpen(new URL(url).host, { resolves: tunnelResolves, healthy, stop: gone });
      if (gone()) return;
      if (!open) { log("터널 주소가 끝내 안 열려 cloudflared 를 다시 띄움"); child.kill(); return; }
      misses = 0;
      log(`터널 열림 ${Math.round((Date.now() - from) / 1000)}초 만에 (주소를 타볼까에 알림)`);
      retry(() => register(tunnel, key));
      beat = setInterval(() => register(tunnel, key), BEAT_MS);
      check = setInterval(async () => {
        const ok = await healthy(new URL(tunnel).host);
        if (ok) { misses = 0; return; }
        misses++;
        log(`터널 확인 실패 ${misses}번`);
        if (misses < CHECK_FAILS) return;
        // 이 기계가 타볼까에도 못 닿으면 인터넷이 잠깐 끊긴 것: 터널을 다시 띄우면 주소만 바뀌고(타볼까는 옛 주소를 씀) 나아지지 않음 (2026-12-20)
        const online = await fetch(SERVER + "/w/relay/status", { signal: AbortSignal.timeout(10000) }).then((r) => r.ok, () => false);
        if (!online) { log("타볼까에도 안 닿음: 인터넷이 잠깐 끊긴 것으로 보고 터널은 그대로"); return; }
        log("터널이 안 닿아 cloudflared 를 다시 띄움"); child.kill();
      }, CHECK_MS);
    }
  };
  child.stdout.on("data", onData(tunnelFinder()));
  child.stderr.on("data", onData(tunnelFinder()));
  // 못 띄웠을 때(error)와 끝났을 때(exit) 둘 다 올 수 있어서 한 번만 다시 띄움 (못 띄우면 1분 뒤)
  const restart = (why, ms) => {
    if (again) return;
    again = true;
    clearTimeout(opening);
    clearInterval(beat);
    clearInterval(check);
    log(`${why}, ${ms / 1000}초 뒤 다시`);
    setTimeout(() => startTunnel(key), ms);
  };
  child.on("error", (e) => restart(`cloudflared 를 띄우지 못함: ${e.code || e.message}`, 60000));
  child.on("exit", (code) => restart(`cloudflared 끝남 (${code})`, 10000));
}

function main() {
  toFile = true;
  if (!addMissingCa()) log("Node 가 옛 판이라 제주 버스정보 중간 인증서를 못 더함");
  // 왜 꺼졌는지 남김 (기록 없이 꺼지면 원인을 알 수 없었음)
  process.on("uncaughtException", (e) => { log(`멈춤: ${e && e.stack ? e.stack.split(String.fromCharCode(10))[0] : e}`); process.exit(1); });
  process.on("exit", (code) => { try { appendFileSync(join(LOG_DIR, new Date().toISOString().slice(0, 10) + ".log"), `${new Date().toISOString()} 끝남 (${code})` + String.fromCharCode(10)); } catch { /* 무시 */ } });
  const key = (process.env.RELAY_KEY || "").trim() || prop("RELAY_KEY");
  if (!key) {
    console.error("local.properties 에 RELAY_KEY 가 없어요. deploy.ps1 을 한 번 실행하면 만들어져요");
    process.exit(1);
  }
  let packedN = 0, rawB = 0, zipB = 0, packHour = new Date().getUTCHours();
  http.createServer(async (req, res) => {
    const out = pack(req.headers["accept-encoding"], await handle(req, key).catch(() => ({ status: 500, headers: {}, body: "error" })));
    if (out.packed) {
      if (!packedN && !rawB) log(`압축해서 보내기 시작 (${Math.round(out.packed[0] / 1024)}KB → ${Math.round(out.packed[1] / 1024)}KB)`);
      packedN++; rawB += out.packed[0]; zipB += out.packed[1];
      // 압축 기록은 한 시간에 한 번 (보낸 양이 얼마나 줄었는지)
      const h = new Date().getUTCHours();
      if (h !== packHour) { log(`압축 지난 한 시간 ${packedN}번 ${Math.round(rawB / 1024)}KB → ${Math.round(zipB / 1024)}KB`); packedN = rawB = zipB = 0; packHour = h; }
    }
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  }).listen(PORT, "127.0.0.1", () => {
    log(`중계 켜짐 127.0.0.1:${PORT}`);
    startTunnel(key);
    // 노트북은 /etc/tagohub-relay.env 의 CRON_KEY, 이 PC 는 local.properties 의 CRON_KEY (노트북이 꺼져 이 PC 가 대신 맡을 때, 2026-11-23)
    const cronKey = (process.env.CRON_KEY || prop("CRON_KEY") || "").trim();
    if (cronKey) { log("예약 작업도 1분마다 부름"); cronLoop(cronKey); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
