"""배포할 때 받는 지자체 공식 배차시간표 (서버(클라우드)에서는 접속이 막힌 지역용).

천안(its.cheonan.go.kr)·구미(bis.gumi.go.kr) 버스정보시스템은 클라우드 서버에서 오는 요청을 받지 않아,
(안동 bus.andong.go.kr·거제 bis.geoje.go.kr 도 여기서: 거제는 옛 암호 방식·양식 요청이라 서버에서 받기 어려움, 2026-11-24)
(제천 its.jecheon.go.kr 운행시간표도 여기서 7일마다, 2026-11-26)
(밀양 bis.miryang.go.kr 노선별 시간표도 여기서 7일마다, 2026-11-30)
deploy.ps1 을 실행하는 컴퓨터에서 받아 웹 자료 조각(public/data/times/<지역>.json)으로 같이 올림.
형식: {노선 9자리: {"weekday": [분...], "sat": [...], "holi": [...], "exact"?: true, "source": "..."}}
exact: 빈 요일 칸은 그날 운행 없음 (없으면 웹이 토·일 빈 칸을 평일 시각으로 채움)
실패해도 배포는 계속 (그 지역은 첫차·막차 예상 시각으로 보임).
"""
import argparse
import json
import pathlib
import re
import os
import shutil
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (compatible; TagoHub/1.0)", "Accept-Language": "ko-KR,ko;q=0.9"}
CHEONAN = "https://its.cheonan.go.kr"
GUMI = "https://bis.gumi.go.kr"
JECHEON = "https://its.jecheon.go.kr/bis/"
MIRYANG = "https://bis.miryang.go.kr/"


def _curl():
    """윈도우에 들어 있는 curl (윈도우 인증서 저장소를 쓰고, 빠진 중간 인증서도 스스로 받아 옴)"""
    win = pathlib.Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "curl.exe"
    return str(win) if win.exists() else shutil.which("curl")


def _cert_failed(e):
    return isinstance(e, ssl.SSLCertVerificationError) or isinstance(getattr(e, "reason", None), ssl.SSLCertVerificationError)


def _get(url, data=None, timeout=20):
    """[url] 본문 (data 가 있으면 양식 POST, 빈 dict 도 POST).
    인증서 확인에 실패하면 curl 로 다시 (확인은 그대로 함). 파이썬은 사이트가 빠뜨린 중간 인증서를 받아 오지 못하고
    새 루트 인증서도 모름: 구미는 중간 인증서를 보내지 않고, 천안은 2026-12 GlobalSign R46 으로 바뀌어 받기 실패했음"""
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except Exception as e:
        curl = _curl() if _cert_failed(e) else None
        if not curl:
            raise
    cmd = [curl, "-sS", "--fail", "--compressed", "--max-time", str(timeout), "-A", UA["User-Agent"], "-H", "Accept-Language: " + UA["Accept-Language"]]
    if body is not None:
        cmd += ["-H", "Content-Type: application/x-www-form-urlencoded", "--data-binary", "@-"]
    p = subprocess.run(cmd + [url], input=body or b"", capture_output=True, timeout=timeout + 10)
    if p.returncode:
        raise OSError(f"curl {p.returncode}: {p.stderr.decode('utf-8', 'replace').strip()[:200]}")
    return p.stdout


def _req(url, data=None, timeout=20):
    return _get(url, data, timeout).decode("utf-8", "replace")


def clock_list(items):
    out = set()
    for t in items:
        m = re.match(r"\s*(\d{1,2}):?(\d\d)\b", str(t or ""))
        if m and int(m.group(1)) < 30 and int(m.group(2)) < 60:
            out.add(int(m.group(1)) * 60 + int(m.group(2)))
    return sorted(out)


def parse_cheonan_html(html):
    """천안 시간표 창: <dt>평일 출발시간</dt> 다음 <dd>시각</dd> 들 (주말·공휴일 칸도 같은 모양)"""
    def part(label):
        i = html.find(f"<dt>{label} 출발시간</dt>")
        if i < 0:
            return []
        rest = html[i + 10:]
        end = rest.find("<dt>")
        return clock_list(re.findall(r"<dd>\s*(\d{1,2}:\d\d)", rest if end < 0 else rest[:end]))
    weekday = part("평일")
    if not weekday:
        return None
    sat, holi = part("주말"), part("공휴일")
    return {"weekday": weekday, "sat": sat or weekday, "holi": holi or sat or weekday, "source": "천안시 버스정보시스템"}


def cheonan_route_ids():
    ids, page = [], 1
    while page < 60:
        j = json.loads(_req(CHEONAN + "/bis/getBusTimeTable.do", {"thisPage": page, "searchKeyword": ""}))
        rows = j.get("resultList") or []
        if not rows:
            break
        ids += [str(r["ROUTE_ID"]) for r in rows if r.get("ROUTE_ID")]
        if len(ids) >= int(rows[0].get("TABLE_CNT") or 0):
            break
        page += 1
    return list(dict.fromkeys(ids))


def cheonan_one(rid):
    rows = json.loads(_req(CHEONAN + "/bis/getRouteList.do", {"searchKeyword": rid})).get("resultList") or []
    it = next((x for x in rows if str(x.get("ROUTE_ID")) == rid), None)
    if not it:
        return None
    q = urllib.parse.urlencode({"routeName": it.get("ROUTE_NAME", ""), "routeDirection": it.get("ROUTE_DIRECTION", ""), "relayAreacode": it.get("RELAY_AREACODE", ""),
                                "routeExplain": "", "stName": "", "edName": "", "fstTime": it.get("FST_TIME") or "", "lstTime": it.get("LST_TIME") or "",
                                "routeDLength": it.get("ROUTE_DLENGTH") or "", "avgTime": it.get("AVG_TIME") or ""})
    return parse_cheonan_html(_req(CHEONAN + "/bis/showBusTimeTable.do?" + q))


def gumi_all():
    """구미: 노선 목록(routeId) → 평일(bType 0)·주말(2) 출발 시각"""
    rows = json.loads(_req(GUMI + "/localbus/selectBusRouteList", {})).get("rows") or []
    out = {}
    for rid in dict.fromkeys(str(r.get("routeId")) for r in rows if r.get("routeId")):
        try:
            day = lambda b: clock_list(x.get("starttime") for x in (json.loads(_req(GUMI + "/localbus/getTimetableInfo", {"routeId": rid, "bType": b})).get("rows") or []))
            w, h = day(0), day(2)
            if w:
                out[rid] = {"weekday": w, "sat": h or w, "holi": h or w, "source": "구미시 버스정보시스템"}
        except Exception:
            pass
        time.sleep(0.1)
    return out, len(rows)


def andong_all():
    """안동: 시간표 목록 한 번 (holidayType 1 평일, 2 휴일) → {노선 9자리: 출발 시각}"""
    import build_data as bd
    items = bd.fetch_andong()
    by = {}
    for it in items:
        rid = str(it.get("routeId") or "")
        mins = clock_list(str(it.get("strtTm") or "").split(","))
        if rid and mins:
            by.setdefault(rid, {}).setdefault(str(it.get("holidayType")), set()).update(mins)
    out = {}
    for rid, d in by.items():
        w, h = sorted(d.get("1", ())), sorted(d.get("2", ()))
        out[rid] = {"weekday": w or h, "sat": h or w, "holi": h or w, "source": "안동시 버스정보시스템"}
    return out, len(by)


def geoje_all():
    """거제: 노선마다 시간표 표 (평일·휴일 칸) → {노선 번호: 출발 시각}"""
    import build_data as bd
    got = bd.fetch_geoje(None, days=True)
    out = {}
    for lid, (w, h) in got.items():
        w, h = clock_list(w), clock_list(h)
        out[lid] = {"weekday": w or h, "sat": h or w, "holi": h or w, "source": "거제시 버스정보시스템"}
    return out, len(got)


CACHE = pathlib.Path(__file__).resolve().parent / "cache" / "times"


def cheonan_all():
    out = {}
    ids = cheonan_route_ids()
    for rid in ids:
        try:
            t = cheonan_one(rid)
            if t:
                out[rid] = t
        except Exception:
            pass
        time.sleep(0.1)
    return out, len(ids)


def gangneung_all():
    """강릉: 공공데이터포털 배차정보 파일(pipeline/static_routes/gangneung/deps.csv)에서. 받을 것 없음"""
    sys.path.insert(0, str(pathlib.Path(__file__).parent))
    import build_data
    got = {rid: {**d, "source": "강릉시 배차정보 (공공데이터포털)"} for rid, d in build_data.gangneung_deps().items()}
    return got, len(got)


def parse_jecheon(rows):
    """제천 교통정보센터 운행시간표(getBusTimeDetail.do resultList) → 기점 출발 시각.
    BUS_DAY_TYPE: WEEKDAY 평일, HOLIDAY 휴일(토·일), VAC_* 방학(기간을 몰라 안 씀), 없는 줄은 평일로.
    평일만 다니는 노선이 79개라 빈 휴일 칸이 "운행 없음"이 되게 exact (웹이 평일 시각으로 채우지 않음)"""
    def times(*kinds):
        return clock_list([r.get("DEPARTURE_TIME") for r in rows if (r.get("BUS_DAY_TYPE") or "WEEKDAY") in kinds])
    weekday, holi = times("WEEKDAY"), times("HOLIDAY")
    if not weekday and not holi:
        weekday, holi = times("VAC_WEEKDAY"), times("VAC_HOLIDAY")
    if not weekday and not holi:
        return None
    return {"weekday": weekday, "sat": holi, "holi": holi, "exact": True, "source": "제천시 교통정보센터 운행시간표"}


def jecheon_all():
    """제천 시내·농어촌버스: 노선 목록(getRouteListNew.do) → 노선마다 운행시간표. 노선 ID 가 TAGO(JCB+9자리)와 같음"""
    routes = json.loads(_req(JECHEON + "getRouteListNew.do", {})).get("resultList") or []
    got = {}
    for r in routes:
        rid = str(r.get("ROUTE_ID") or "")
        if not re.fullmatch(r"\d{9}", rid):
            continue
        try:
            t = parse_jecheon(json.loads(_req(JECHEON + "getBusTimeDetail.do", {"routeId": rid})).get("resultList") or [])
        except Exception:
            t = None
        if t:
            got[rid] = t
        time.sleep(0.2)
    return got, len(routes)


def _req_kr(url, data=None, timeout=20):
    """EUC-KR(CP949) 페이지 (밀양 버스정보시스템). POST 는 빈 본문이라도 길이를 보내야 받음 (안 보내면 411)"""
    return _get(url, data, timeout).decode("cp949", "replace")


def miryang_lines(html):
    """밀양 노선별 시간표 목록(board/bus_location.asp) → {노선 id: 시간표 종류 집합} (A 평일, C 주말, E 공휴일, K 장날)"""
    out = {}
    for lid, kind in re.findall(r"ShowTimeTable\('(\d+)',\s*'[^']*',\s*'([A-Z])'\)", html):
        out.setdefault(lid, set()).add(kind)
    return out


def parse_miryang(html):
    """밀양 시간표 표(bus_map/ajax/timetable.asp): 칸 셋(순번·기점출발·회차지출발)에 시각이 <p> 로 → 기점 출발 시각 [분]"""
    tds = re.findall(r"<td[^>]*>(.*?)</td>", html, re.S)
    return clock_list(re.findall(r"<p[^>]*>(.*?)</p>", tds[1], re.S)) if len(tds) >= 2 else []


def miryang_all():
    """밀양 시내·농어촌버스: 노선 id 가 TAGO(MYB+id)와 같음. 평일(A)·주말(C)·공휴일(E) 기점 출발. 장날(K)은 날을 몰라 안 씀.
    평일 시간표만 있는 노선은 토·일 칸을 비워 둠 (웹이 평일 시각으로 채움: 매일 같은 시각인 농어촌 노선이 많음)"""
    lines = miryang_lines(_req_kr(MIRYANG + "board/bus_location.asp?pageSize=1000"))
    got = {}
    for lid, kinds in lines.items():
        t = {}
        for kind, key in (("A", "weekday"), ("C", "sat"), ("E", "holi")):
            if kind not in kinds:
                continue
            try:
                t[key] = parse_miryang(_req_kr(MIRYANG + f"bus_map/ajax/timetable.asp?line_id={lid}&line_type={kind}", {}))
            except Exception:
                pass
            time.sleep(0.2)
        if t.get("weekday") or t.get("sat"):
            sat = t.get("sat") or []
            got[lid] = {"weekday": t.get("weekday") or sat, "sat": sat, "holi": t.get("holi") or sat, "source": "밀양시 버스정보시스템 노선별 시간표"}
    return got, len(lines)


def sokcho_all():
    """속초 시내·마을버스: 속초시 버스정보시스템 배차시간표를 옮긴 파일(pipeline/static_routes/sokcho/deps.csv)에서"""
    sys.path.insert(0, str(pathlib.Path(__file__).parent))
    import build_data
    got = {rid: {**d, "source": "속초시 버스정보시스템 배차시간표"} for rid, d in build_data.static_deps(build_data.STATIC_ROUTES / "sokcho" / "deps.csv").items()}
    return got, len(got)


def gimhae_all():
    """김해: 공공데이터포털 운행시간표(pipeline/static_routes/gimhae/deps.csv, 만드는 도구 build_gimhae_deps.py)에서. 받을 것 없음.
    휴일 시트에 없는 노선(도시형·진례·한림버스)은 휴일에 안 다니는 것이라 exact"""
    sys.path.insert(0, str(pathlib.Path(__file__).parent))
    import build_data
    got = {}
    for rid, d in build_data.static_deps(build_data.STATIC_ROUTES / "gimhae" / "deps.csv").items():
        got[rid] = {**d, "source": "김해시 시내버스 운행시간표 (공공데이터포털)"}
        if not d.get("holi"):
            got[rid].update(holi=[], exact=True)
    return got, len(got)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="public/data 폴더")
    ap.add_argument("--max-age-days", type=float, default=7, help="보관한 시간표가 이보다 새것이면 다시 받지 않음 (0 이면 늘 받음)")
    a = ap.parse_args()
    # 받은 시간표는 pipeline/cache/times 에 보관 (public/data 는 배포 때마다 build_web_data.py 가 지우고 새로 만듦)
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = pathlib.Path(a.out) / "times"
    dest.mkdir(parents=True, exist_ok=True)
    for area, name, fetch_all in (("cheonan", "천안", cheonan_all), ("gumi", "구미", gumi_all), ("andong", "안동", andong_all), ("geoje", "거제", geoje_all), ("gangneung", "강릉", gangneung_all), ("sokcho", "속초", sokcho_all), ("jecheon", "제천", jecheon_all), ("miryang", "밀양", miryang_all), ("gimhae", "김해", gimhae_all)):
        kept = CACHE / f"{area}.json"
        # 강릉·속초·김해는 저장소 파일이라 늘 새로 만듦
        age = (time.time() - kept.stat().st_mtime) / 86400 if kept.exists() and area not in ("gangneung", "sokcho", "gimhae") else None
        if age is not None and age < a.max_age_days:
            print(f"  {name} 배차시간표: {age:.1f}일 전에 받은 것 사용 ({a.max_age_days:g}일마다 새로 받음)")
        else:
            try:
                got, n = fetch_all()
                print(f"  {name} 배차시간표 {len(got)}/{n}개 노선")
                if got:
                    kept.write_text(json.dumps(got, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            except Exception as e:
                print(f"  {name} 배차시간표 받기 실패 (건너뜀): {e}")
        if kept.exists():
            shutil.copyfile(kept, dest / f"{area}.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
