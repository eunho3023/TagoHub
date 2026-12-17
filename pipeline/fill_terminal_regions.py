"""
고속·시외버스 터미널 중 시·도·위치가 빈 곳을 다시 찾아 채운다 → app/src/main/assets/coach_terminals.tsv (웹은 build_web_data.py 가 복사)

build_terminal_geo.py 는 "이름 + 터미널"로 카카오 장소를 찾아서, 터미널이 아닌 길가 정류소(호계동·용인신갈·영통·배방정류소 …)
97곳은 시·도와 위치가 비어 있었음 (2026-11-22). 웹·앱 터미널 목록에서 지역 칸이 비고, '지역별'에서 "기타"로 묶였음.
여기서는 "이름 정류소/정류장/버스정류장"까지 더 찾아 보고, 찾은 시·도가 같은 번호대(고속 NAEK 첫 자리, 시외 NAI 두 자리) 터미널들의
시·도와 맞을 때만 채운다 (같은 이름의 다른 지역 정류장을 잡지 않게). 못 찾은 곳은 그대로 비워 둠. 여러 번 돌려도 같은 결과

  python pipeline/fill_terminal_regions.py    # local.properties 의 KAKAO_REST_KEY 사용
"""
import collections
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TSV = ROOT / "app" / "src" / "main" / "assets" / "coach_terminals.tsv"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_terminal_geo import prop, region_of  # noqa: E402


# 손으로 정한 곳 (카카오로 찾으면 엉뚱한 곳이 나오거나 못 찾음): 이름으로 시·도가 분명한 곳만, 위치는 비움.
# 부산시외는 경남 쪽 다른 장소가 잡혔음
SKIP = {"NAEK701"}
BY_HAND = {
    "NAEK701": "부산", "NAEK703": "부산", "NAEK740": "부산",            # 부산시외·부산사상·김해공항(부산 강서구)
    "NAEK737": "경남",                                                    # 장유인천(김해 장유)
    "NAEK161": "경기", "NAEK141": "경기", "NAEK144": "경기", "NAEK153": "경기", "NAEK155": "경기",  # 용인기흥역·여주프리·부밭·삼계리·초부리 (번호대 경기)
    "NAEK357": "충북", "NAEK371": "충남", "NAEK466": "충남",            # 오송단지·한국전통대(부여)·대천욕장(보령)
    "NAEK644": "전북", "NAEK893": "경북", "NAEK934": "경북",            # 전북강진(임실)·내남(경주)·석적(칠곡)
    "NAEK963": "경기",                                                    # 성남속리 (NAEK96x 는 성남터미널 회사별 자리: 성남금호·동양·중앙·고려)
    "NAI3174801": "충남",                                                 # 신평 (당진 신평면, NAI31 번호대가 충남)
    "NAI3710402": "경북",                                                 # 한방단지 (국토교통부 시외 터미널 목록의 cityName 이 경상북도)
}
# 카카오가 같은 이름의 다른 지역을 잡아 시·도가 틀린 곳: 시·도를 고치고 위치는 비움
WRONG = {
    "NAEK965": "경기",   # 성남천일 (성남터미널 회사별 자리인데 전남으로 잡혔음)
    "NAEK123": "경기",   # 동천(호남) (용인 동천 정류소, 울산 동천으로 잡혔음)
}
# 카카오가 같은 이름의 다른 지역(대개 서울·경기 가게)을 잡아 시·도와 위치가 모두 틀렸던 곳 (2026-11-30 점검: 번호대 시·도와 다르고
# 번호대 터미널 중심에서 120km 넘게 떨어진 곳, 예: 순천만이 서울 강남에). 시·도를 고치고 그 시·도 안에서만 위치를 다시 찾음 (못 찾으면 비움)
RELOCATE = {
    "NAEK517": "전남", "NAEK593": "전남", "NAEK594": "전남", "NAEK584": "전남",   # 순천만·임자(대광)·임자(진리)·문장
    "NAEK471": "경기", "NAEK470": "경기",                                          # 동백(용인)·명지대(용인)
    "NAEK889": "경북", "NAEK855": "경북", "NAEK892": "경북",                       # 석계·삼근·인보
    "NAEK211": "강원", "NAEK386": "충남", "NAEK380": "충남", "NAEK404": "충북",   # 동해그린·성연(서산)·연무대(논산)·관기(보은)
    "NAEK605": "전북",                                                             # 호남제일
    "NAI5020101": "경남", "NAI5204401": "경남", "NAI5230201": "경남", "NAI5036501": "경남",  # 가야·가야주공(함안)·쌍계사·부곡
    "NAI5535901": "전북", "NAI5593901": "전북",                                    # 장신대·강진(전북)
    "NAI5791001": "전남", "NAI5956101": "전남",                                    # 광천(전남)·소록도
    "NAI3153401": "충남", "NAI3194501": "충남", "NAI3245301": "충남", "NAI3331201": "충남", "NAI3367401": "충남",  # 신창·운산·신양·화성(청양)·장항
    "NAI2710401": "충북", "NAI2746901": "충북", "NAI2747801": "충북",              # 백운(제천)·교통대학·건국대(충주)
    "NAI2570801": "강원",                                                          # 대진
}
# 카카오 이름 찾기로 못 찾던 자리를 하나씩 확인해 넣은 위치 (2026-11-30). 맨 마지막에 덮어씀: id → (시·도, 위도, 경도)
# 이웃 번호(같은 노선의 앞뒤 정류장)로 어디인지 보고, 카카오의 터미널·정류장·역·마을 자리로. "≈" 는 정류장이 안 나와 면사무소·마을 중심
# 한방단지(NAI3710402): 상주 은척면 한방산업단지 (상주시 2017-12 노선 연장 기사, 같은 번호대 함창·화령·상주), 신평(NAI3174801): 당진 신평고속버스정류장 (덕평로 1392) — 2026-12-01
FIXED = {
    "NAEK123": ("경기", 37.338787, 127.103131),   # 동천(호남): 용인 동천역환승정류장
    "NAEK141": ("경기", 37.241184, 127.613435),   # 여주프리: 여주프리미엄아울렛정류장
    "NAEK144": ("경기", 37.259848, 127.490468),   # 부밭: 이천 부발역
    "NAEK153": ("경기", 37.288386, 127.238319),   # 삼계리: 용인 포곡읍 삼계리 ≈ (둔전·모현 사이)
    "NAEK155": ("경기", 37.312954, 127.240896),   # 초부리: 용인 모현읍 초부리휴게소사거리 ≈
    "NAEK161": ("경기", 37.274891, 127.116168),   # 용인기흥역: 기흥역시외버스정류소
    "NAEK357": ("충북", 36.637043, 127.327269),   # 오송단지: 오송생명과학단지
    "NAEK371": ("충남", 36.307299, 126.897504),   # 한국전통대: 부여 한국전통문화대학교
    "NAEK466": ("충남", 36.316858, 126.513561),   # 대천욕장: 대천해수욕장고속시외버스정류장
    "NAEK644": ("전북", 35.529426, 127.160872),   # 전북강진: 임실 강진공용버스터미널
    "NAEK701": ("부산", 35.284773, 129.095472),   # 부산시외: 부산종합버스터미널(노포)
    "NAEK703": ("부산", 35.163239, 128.982525),   # 부산사상: 부산서부버스터미널
    "NAEK737": ("경남", 35.201487, 128.813804),   # 장유인천: 장유고속버스환승정류장
    "NAEK740": ("부산", 35.172488, 128.946785),   # 김해공항
    "NAEK889": ("경남", 35.411723, 129.076170),   # 석계: 양산 상북면 석계리 ≈ (번호가 동래·양산 다음, 포항 쪽으로 잘못 찍혔던 것)
    "NAEK892": ("울산", 35.644905, 129.160770),   # 인보: 울주 두서면 인보 (번호가 언양 다음·경주 앞)
    "NAEK893": ("경북", 35.752403, 129.200120),   # 내남: 경주 내남면 ≈
    "NAEK934": ("경북", 36.066812, 128.400794),   # 석적: 칠곡 석적읍 ≈ (구미·왜관 사이)
    "NAEK963": ("경기", 37.413125, 127.127415),   # 성남속리: 성남종합버스터미널
    "NAEK965": ("경기", 37.413125, 127.127415),   # 성남천일: 성남종합버스터미널
    "NAI1082301": ("경기", 37.857203, 126.787014),  # 문산공용: 문산시외고속버스정류소
    "NAI1176903": ("경기", 37.748289, 127.085644),  # 낙양동차고지: 의정부시버스공영차고지
    "NAI1227501": ("경기", 37.575946, 127.224267),  # 쌍용스위닷홈(덕소)
    "NAI1654501": ("경기", 37.253536, 127.072551),  # 영통(더마레보호텔)공항행
    "NAI1741901": ("경기", 37.119842, 127.627170),  # 장호원공용: 장호원버스터미널
    "NAI1812702": ("경기", 37.135615, 127.049998),  # 세교한신더휴(오산)
    "NAI2405901": ("강원", 38.238738, 127.437255),  # 와수리: 와수터미널
    "NAI2596101": ("강원", 37.171786, 129.337308),  # 호산: 삼척 호산버스정류장
    "NAI3015401": ("세종", 36.469223, 127.273657),  # 세종시: 세종고속시외버스터미널
    "NAI4105201": ("대구", 35.899841, 128.637838),  # 대구공항
    "NAI4620402": ("부산", 35.284773, 129.095472),  # 노포: 부산종합버스터미널
    "NAI4671801": ("부산", 35.172488, 128.946785),  # 김해공항
    "NAI4671804": ("부산", 35.172811, 128.947657),  # 김해공항국제(세인공항리무진): 국제선 도착
    "NAI4671806": ("부산", 35.172811, 128.947657),  # 김해공항(태화)국제
    "NAI4773401": ("부산", 35.205721, 129.076569),  # 부산동래: 동래시외버스정류소
    "NAI4808801": ("부산", 35.166850, 129.170129),  # 부산해운대(수도권): 해운대(수도권)시외버스정류소
    "NAI4809501": ("부산", 35.165166, 129.160601),  # 부산해운대: 해운대시외버스정류소
    "NAI5036501": ("경남", 35.437555, 128.590542),  # 부곡: 창녕 부곡버스터미널
    "NAI5204401": ("경남", 35.275487, 128.397605),  # 가야주공(함안): 함안 가야읍 도항주공1단지
    "NAI3710402": ("경북", 36.534778, 128.039378),  # 한방단지: 상주 은척면 상주한방산업단지 정류장
    "NAI3174801": ("충남", 36.879092, 126.751897),  # 신평: 당진 신평고속버스정류장
}
# 고를 수 없는 자리: 2026-11-22 국토교통부 고속버스 조회에서 서울경부·센트럴시티·동서울·인천공항 T1/T2·대전복합·광주 오가는 차가
# 한 대도 없고, 이름만으로 어디인지 알 수 없음 (공항왕복·평동)
GONE = {"NAEK124", "NAEK458"}
# 탈 수 없는 자리(요금 정산용 "통합단말", "…_수수료")는 목록에서 뺌
JUNK = re.compile(r"^통합단말$|_수수료$")


def band(tid: str) -> str:
    """같은 지역끼리 모인 번호대: 고속 NAEK + 첫 자리, 시외 NAI + 두 자리"""
    return tid[:5] if tid.startswith("NAEK") else tid[:5] if tid.startswith("NAI") else tid[:4]


def search(query: str, rest: str):
    url = "https://dapi.kakao.com/v2/local/search/keyword.json?" + urllib.parse.urlencode({"query": query, "size": 15})
    req = urllib.request.Request(url, headers={"Authorization": f"KakaoAK {rest}"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8")).get("documents", [])


def find(name: str, allowed: set, rest: str):
    """이름이 맞고 시·도가 [allowed] 안인 장소 (교통 분류 먼저). 못 찾으면 None"""
    base = re.sub(r"\(.*?\)", "", name).replace("정류소", "").strip()
    hint = (re.search(r"\((.*?)\)", name) or [None, ""])[1]
    want = base.replace(" ", "")
    for q in (f"{base} 정류소", f"{base} 버스정류장", f"{base} 정류장", f"{hint} {base}".strip(), base):
        try:
            docs = search(q, rest)
        except Exception as e:  # 한도·연결 문제는 건너뜀
            print("  카카오 오류", q, e, file=sys.stderr)
            continue
        time.sleep(0.05)
        ok = []
        for d in docs:
            region = region_of(d.get("address_name", ""))
            if region in allowed and want[:2] in d["place_name"].replace(" ", ""):
                ok.append((d, region))
        ok.sort(key=lambda x: ("교통" not in x[0].get("category_name", ""), "정류" not in x[0]["place_name"] and "터미널" not in x[0]["place_name"]))
        if ok:
            d, region = ok[0]
            return float(d["y"]), float(d["x"]), region
    return None


def find_terminal(name: str, allowed: set, rest: str):
    """이름 + 터미널·버스터미널·시외버스로, 시·도가 [allowed] 안이고 이름 앞 두 글자가 든 곳. 못 찾으면 None"""
    base = re.sub(r"\(.*?\)", "", name).strip()
    hint = (re.search(r"\((.*?)\)", name) or [None, ""])[1]
    want = base.replace(" ", "")
    for q in (f"{hint} {base} 터미널".strip(), f"{base} 버스터미널", f"{base} 터미널", f"{base} 시외버스"):
        try:
            docs = search(q, rest)
        except Exception as e:
            print("  카카오 오류", q, e, file=sys.stderr)
            continue
        time.sleep(0.05)
        for d in docs:
            if region_of(d.get("address_name", "")) in allowed and want[:2] in d["place_name"].replace(" ", "") and \
                    ("터미널" in d["place_name"] or "정류" in d["place_name"] or "교통" in d.get("category_name", "")):
                return float(d["y"]), float(d["x"]), region_of(d["address_name"])
    return None


def main():
    rest = prop("KAKAO_REST_KEY")
    rows = [l.split("\t") for l in TSV.read_text(encoding="utf-8").splitlines() if l.strip()]
    rows = [r + [""] * (5 - len(r)) for r in rows]
    rows = [r for r in rows if not JUNK.search(r[1].strip()) and r[0] not in GONE]
    for r in rows:
        if r[0] in RELOCATE:
            r[2], r[3], r[4] = RELOCATE[r[0]], "", ""
        if r[0] in WRONG:
            r[2], r[3], r[4] = WRONG[r[0]], "", ""
        if r[0] in BY_HAND and not r[2]:
            r[2] = BY_HAND[r[0]]
    # 번호대마다 시·도 (그 번호대 터미널의 10% 넘는 시·도만 받아들임)
    by = collections.defaultdict(collections.Counter)
    for r in rows:
        if r[2]:
            by[band(r[0])][r[2]] += 1
    filled = 0
    for r in rows:
        if r[2]:
            continue
        c = by.get(band(r[0]), collections.Counter())
        total = sum(c.values())
        allowed = {k for k, v in c.items() if total and v / total > 0.1}
        if not allowed:
            continue
        if r[0] in SKIP:
            continue
        g = find(r[1], allowed, rest)
        if g:
            r[2], r[3], r[4] = g[2], f"{g[0]:.6f}", f"{g[1]:.6f}"
            filled += 1
            print(f"  {r[0]} {r[1]} → {g[2]} ({g[0]:.5f}, {g[1]:.5f})")
    # 시·도를 바로잡은 곳: 그 시·도 안에서만 위치를 다시 찾음 (터미널 이름으로 먼저)
    moved = 0
    for r in rows:
        if r[0] not in RELOCATE or r[3]:
            continue
        g = find_terminal(r[1], {r[2]}, rest) or find(r[1], {r[2]}, rest)
        if g:
            r[3], r[4] = f"{g[0]:.6f}", f"{g[1]:.6f}"
            moved += 1
            print(f"  {r[0]} {r[1]} → {r[2]} ({g[0]:.5f}, {g[1]:.5f})")
        else:
            print(f"  {r[0]} {r[1]} → {r[2]} (위치 못 찾아 비움)")
    print(f"시·도 바로잡은 {len(RELOCATE)}곳 중 위치 {moved}곳 다시 찾음")
    for r in rows:
        if r[0] in FIXED:
            sido, la, ln = FIXED[r[0]]
            r[2], r[3], r[4] = sido, f"{la:.6f}", f"{ln:.6f}"
    TSV.write_text("\n".join("\t".join(r) for r in rows) + "\n", encoding="utf-8")
    left = sum(1 for r in rows if not r[2])
    print(f"{TSV.name}: {filled}곳 채움, 아직 빈 곳 {left}", flush=True)


if __name__ == "__main__":
    main()
