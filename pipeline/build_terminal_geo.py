"""고속·시외버스 터미널의 시·도와 위치를 모아 app/src/main/assets/coach_terminals.tsv 로 만든다. (공공 자료만, 2026-12-22 카카오 대신)

TAGO 의 터미널 목록(고속 ExpBusInfo, 시외 SuburbsBusInfo)에는 위치가 없고, 고속은 시·도도 없다. 이름으로 찾아 채운다.
  1) 국가교통DB GTFS 의 시외·고속 정류장 (pipeline/cache/gtfs, 이름이 "전주<고속>[전주]" 꼴이라 시·군을 앎)
  2) 브이월드 장소의 버스터미널·정류장. 1) 에서 찾았으면 그 둘레의 터미널 건물로 맞추고, 없으면 이름이 맞는 곳
같은 이름이 여러 시·도에 있으면 시외는 ID 의 우편번호, 고속은 같은 번호대(NAEK 첫 자리) 터미널들의 시·도로 고른다.
이름으로 안 되는 곳은 ALIAS 에 찾을 말을 적어 둔다. 그래도 못 찾으면 위치를 비운다. 여러 번 돌려도 같은 결과

  python pipeline/build_terminal_geo.py [--check 예전.tsv]     # local.properties 의 TAGO_SERVICE_KEY, VWORLD_KEY 사용

출력 형식(탭 구분, 한 줄에 한 터미널): ID  이름  시·도  위도  경도   (위치를 못 찾으면 위도·경도 비움)
그다음 build_coach_stops.py (목록에 없던 정류소 채우기)와 build_coach_weekday.py (좌표로 GTFS 와 잇는 요일표)도 다시 만든다.
"""
import collections
import concurrent.futures
import csv
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vworld  # noqa: E402
from vworld import ROOT, prop  # noqa: E402

OUT = ROOT / "app" / "src" / "main" / "assets" / "coach_terminals.tsv"
GTFS = ROOT / "pipeline" / "cache" / "gtfs"
STOPS = ROOT / "pipeline" / "cache" / "coach_stops.tsv"      # GTFS 에서 뽑은 시외·고속 정류장 (id, 이름, 위도, 경도)
NAMES = ROOT / "pipeline" / "cache" / "coach_names.json"     # TAGO 터미널 목록

SIDO = ("서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주")
LONG = {"충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전라남도": "전남", "경상북도": "경북", "경상남도": "경남"}
CITIES = {   # GTFS 이름 끝 [시군] → 시·도
    "부산": "부산 기장", "대구": "대구 달성 군위", "인천": "인천", "울산": "울산 울주", "세종": "세종", "서울": "서울", "광주": "광주", "대전": "대전",
    "경기": "수원 성남 의정부 안양 부천 광명 평택 안산 고양 구리 남양주 오산 시흥 군포 의왕 하남 용인 이천 안성 광주(경기) 포천 여주 가평 양평 파주 김포 화성 양주 동두천 과천 연천",
    "강원": "춘천 원주 강릉 동해 태백 속초 삼척 홍천 횡성 영월 평창 정선 철원 화천 양구 인제 고성(강원) 양양",
    "충북": "충주 제천 청주 보은 옥천 영동 진천 괴산 음성 단양 증평", "충남": "천안 공주 보령 아산 서산 논산 계룡 당진 금산 부여 서천 청양 홍성 예산 태안 대산 성연",
    "전북": "전주 군산 익산 정읍 남원 김제 완주 진안 무주 장수 임실 순창 고창 부안",
    "전남": "목포 여수 순천 나주 광양 담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안",
    "경북": "포항 경주 김천 안동 구미 영주 영천 상주 문경 경산 의성 청송 영양 영덕 청도 고령 성주 칠곡 예천 봉화 울진 울릉",
    "경남": "창원 진주 통영 사천 김해 밀양 거제 양산 의령 함안 창녕 고성(경남) 남해 하동 산청 함양 거창 합천", "제주": "제주 서귀포",
}
CITY = {c: s for s, cs in CITIES.items() for c in cs.split()}

# 탈 수 없는 자리(요금 정산용 "통합단말", "…_수수료")와, 고속버스 조회에 오가는 차가 없고 어디인지 알 수 없는 공항왕복·평동은 뺌
JUNK = re.compile(r"^통합단말$|_수수료$")
GONE = {"NAEK124", "NAEK458"}
# 이름 그대로는 못 찾거나 다른 지역이 잡히는 곳: ID → 찾을 곳. "g:이름@시군" 은 GTFS 정류장, "p:이름@주소에 든 말" 은 브이월드 장소,
# "-시·도" 는 어디인지 몰라 위치를 비우고 시·도만. 근거: 노선 순서(NAEK92x·93x 는 경부고속도로 정류장이 차례로), 시외 ID 의 우편번호, 터미널 이름
# 고창(NAEK635·NAI5643301)은 2025-07-07 부터 읍내리 675-2 임시터미널 (새 터미널 2027년 말 예정), 대전역(동광장) 시외 정류소는 2026-04-07 부터
ALIAS = dict(l.split(None, 1) for l in """
NAEK045 p:문산역@파주시
NAEK046 p:운정역@파주시
NAEK100 g:인천@인천
NAEK102 p:송내역@부천시
NAEK104 g:김포공항(국내선)@서울
NAEK105 g:인천공항(1터미널)@인천
NAEK106 p:인천대입구역@연수구
NAEK107 g:호계동@안양
NAEK112 p:영통역@수원시
NAEK115 p:화정터미널@덕양구
NAEK116 g:고양@고양
NAEK117 g:인천공항(2터미널)@인천
NAEK119 -경기
NAEK122 p:병점역@화성시
NAEK123 p:동천역환승정류장버스정류장@용인시
NAEK126 p:철산역@광명시
NAEK128 p:병점역@화성시
NAEK129 p:동천역환승정류장버스정류장@용인시
NAEK131 g:중앙대(안성)@안성
NAEK133 g:공도@안성
NAEK134 g:한경대@안성
NAEK136 g:중앙대(안성)@안성
NAEK137 g:대림동산@안성
NAEK138 g:안성시민회관@안성
NAEK141 g:여주아울랫@여주
NAEK142 p:오천리버스정류장@이천시
NAEK144 p:부발역@이천시
NAEK147 g:신철원@철원
NAEK148 g:신철원@철원
NAEK149 g:유방동@용인
NAEK152 p:둔전역@용인시
NAEK153 p:삼계리@용인시
NAEK154 -경기
NAEK155 p:초부리버스정류장@용인시
NAEK156 p:모현읍행정복지센터@용인시
NAEK157 p:매산리@모현
NAEK158 p:양벌삼거리버스정류장@광주시
NAEK159 -경기
NAEK161 g:기흥역@용인
NAEK162 -경기
NAEK163 p:동아방송예술대학교@안성시
NAEK164 g:두원공대@안성
NAEK167 -경기
NAEK168 p:의정부역@의정부시
NAEK171 p:마장면사무소(버스정류장)@이천시
NAEK172 p:부발역@이천시
NAEK174 g:용이동@평택
NAEK179 p:굿모닝병원@평택시
NAEK185 -경기
NAEK187 p:장현@남양주시
NAEK188 p:고석정@철원군
NAEK203 p:가톨릭관동대학교@강릉시
NAEK211 -강원
NAEK221 p:삼척해변@삼척시
NAEK223 -강원
NAEK244 g:원주혁신도시@원주
NAEK245 g:문막@원주
NAEK247 p:건강보험심사평가원@원주시
NAEK248 -강원
NAEK302 g:대전@대전
NAEK306 g:대전청사@대전
NAEK331 g:마전@금산
NAEK335 p:천안종합운동장@천안시
NAEK336 g:온양@아산
NAEK339 g:둔포@아산
NAEK340 g:온양@아산
NAEK341 -충남
NAEK342 p:탕정면행정복지센터@아산시
NAEK344 g:둔포@아산
NAEK345 g:온양@아산
NAEK346 g:천안3공단@천안
NAEK354 g:홍익대(세종)@세종
NAEK355 g:고려대(세종)@세종
NAEK356 g:오송역@청주
NAEK357 p:오송생명과학단지출장소@청주시
NAEK359 p:정부세종2청사입구@세종
NAEK360 p:유성복합터미널@유성구
NAEK361 g:국무조정실@세종
NAEK363 p:아름동복합커뮤니티센터(버스정류장)@세종
NAEK371 g:한국전통문화대@부여
NAEK387 p:꽃지해수욕장@안면읍
NAEK390 g:내포신도시@예산
NAEK449 g:하소동@제천
NAEK461 p:사평리@단양군
NAEK466 p:대천해수욕장@보령시
NAEK470 p:명지대학교자연캠퍼스@용인시
NAEK471 p:동백역@용인시
NAEK472 p:강남마을@용인시
NAEK473 -경기
NAEK474 p:새릉골@용인시
NAEK475 p:구성역@용인시
NAEK476 p:연원마을@용인시
NAEK477 p:보정동행정복지센터@용인시
NAEK478 -경기
NAEK479 -경기
NAEK480 p:독바위@용인시
NAEK481 p:범계역@안양시
NAEK483 p:산의초등학교@수원시
NAEK497 p:꽃지해수욕장@안면읍
NAEK500 g:광주@광주
NAEK504 g:운암동@광주
NAEK511 p:여수엑스포역@여수시
NAEK512 p:CGV순천신대@순천시
NAEK513 g:신대지구@순천
NAEK517 p:순천만국가정원@순천시
NAEK531 g:나주혁신도시@나주
NAEK574 p:완도항@완도군
NAEK579 p:노력항@장흥군
NAEK593 g:대광@신안
NAEK594 g:진리@신안
NAEK605 g:호남제일문@전주
NAEK606 c:35.84996,127.16103@전북
NAEK611 g:대야@군산
NAEK617 p:어양동행정복지센터@익산시
NAEK618 -전북
NAEK621 g:전북혁신도시@완주
NAEK622 g:지방행정연수원@완주
NAEK626 p:덕과면사무소@남원시
NAEK635 c:35.43801,126.69419@전북
NAEK644 g:강진@임실
NAEK701 g:부산@부산
NAEK703 g:부산서부@부산
NAEK716 g:신복@울산
NAEK724 g:진주혁신도시@진주
NAEK736 g:장유@김해
NAEK737 g:장유@김해
NAEK740 g:김해공항(국내선)@부산
NAEK807 g:용계역@대구
NAEK809 p:대구혁신도시@동구
NAEK821 g:김천구미역@김천
NAEK834 g:풍기IC@영주
NAEK846 g:망정동@영천
NAEK855 g:금강송@울진
NAEK862 g:장수@영주
NAEK863 g:꽃동산(하차)@영주
NAEK887 g:동래@부산
NAEK889 p:석계@양산시
NAEK891 g:언양@울주
NAEK892 p:인보@두서면
NAEK893 p:내남면행정복지센터@경주시
NAEK897 p:대창면행정복지센터@영천시
NAEK920 -충북
NAEK922 p:동이@옥천군
NAEK923 p:금강휴게소@옥천군
NAEK925 -충북
NAEK926 p:용산@영동군
NAEK927 p:금계@영동군
NAEK930 p:봉산@김천시
NAEK932 p:대신@김천시
NAEK934 p:석적@칠곡군
NAEK936 g:구미복지@구미
NAEK937 g:구미공단@구미
NAEK941 -서울
NAEK942 -서울
NAEK961 g:성남@성남
NAEK962 g:성남@성남
NAEK963 g:성남@성남
NAEK964 g:성남@성남
NAEK965 g:성남@성남
NAEK966 g:성남@성남
NAEK968 -대구
NAEK503 g:비아(하행)@광주
NAEK935 p:왜관(버스정류장)@칠곡군
NAI3901801 g:군위@군위
NAI0162503 p:수락산역@노원구
NAI0456505 p:동대문디자인플라자@중구
NAI0496801 p:광나루역@광진구
NAI0616401 p:한국도심공항터미널@강남구
NAI0654501 g:서울경부@서울
NAI1029401 p:성사고등학교@고양시
NAI1032301 p:위시티3단지@고양시
NAI1082301 p:문산역@파주시
NAI1093002 p:금촌역@파주시
NAI1100001 p:연천역@연천군
NAI1176903 p:낙양동공영차고지(버스정류장)@의정부시
NAI1227501 p:덕소쌍용스윗닷홈리버@남양주시
NAI1300101 -경기
NAI1302301 p:경기상운하남BRTCNG충전소@하남시
NAI1313401 p:을지대학교버스정류장@성남시
NAI1354401 p:판교풍경채어바니티7단지아파트@성남시
NAI1654501 p:더마레보호텔@수원시
NAI1689001 p:단국대학교죽전캠퍼스@용인시
NAI1707501 p:한국민속촌@용인시
NAI1715801 p:양지면행정복지센터@용인시
NAI1751601 p:동아방송예술대학교@안성시
NAI1812702 p:세교한신더휴@오산시
NAI1850701 p:동탄자이파밀리에@화성시
NAI2238202 g:인천공항(2터미널)@인천
NAI2460501 g:백담입구@인제
NAI2746901 g:한국교통대(충주)@충주
NAI2816403 p:오스코@청주시
NAI2833901 p:율량사천동행정복지센터(버스정류장)@청주시
NAI2878501 g:남청주@청주
NAI3015401 p:세종고속시외버스터미널@세종
NAI3151704 g:온양@아산
NAI3241601 g:내포신도시@예산
NAI3282601 g:금암동@계룡
NAI3417501 p:유성복합터미널@유성구
NAI3691701 g:문경@문경
NAI3710402 g:한방산업단지@상주
NAI3962602 g:부곡동(인천공항행)@김천
NAI4124601 g:동대구@대구
NAI4620401 g:부산@부산
NAI4620402 g:부산@부산
NAI4671804 g:김해공항(국제선)@부산
NAI4671806 g:김해공항(국제선)@부산
NAI4773401 g:동래@부산
NAI4808801 g:해운대@부산
NAI4809501 g:해운대@부산
NAI5153601 p:남산시외버스정류소입구@창원시
NAI5204401 p:도항주공@함안군
NAI5325101 p:고현버스터미널@고현천로
NAI3460401 c:36.33369,127.43718@대전
NAI5493401 g:전주@전주
NAI5535901 g:한일장신대@완주
NAI5643301 c:35.43801,126.69419@전북
NAI5760601 p:성삼재휴게소@구례군
NAI5880301 g:대광@신안
""".strip().splitlines())
# 시외 ID(NAI + 우편번호 다섯 자리 + 차례)의 우편번호 앞 두 자리 → 시·도
ZIP = [(9, "서울"), (20, "경기"), (23, "인천"), (26, "강원"), (29, "충북"), (30, "세종"), (33, "충남"), (35, "대전"), (40, "경북"),
       (43, "대구"), (45, "울산"), (49, "부산"), (53, "경남"), (56, "전북"), (60, "전남"), (62, "광주"), (63, "제주")]


def zip_region(tid):
    if not re.match(r"NAI\d{7}$", tid):
        return ""
    if tid[3:6] == "390":                                       # 군위: 2023-07 경북 → 대구
        return "대구"
    return next(r for z, r in ZIP if int(tid[3:5]) <= z)


def region_of(address: str) -> str:
    first = (address or "").split(" ")[0]
    if first in LONG:
        return LONG[first]
    if first == "전남광주통합특별시":                            # 2026-07 부터. 옛 광주광역시 다섯 구만 광주로
        return "광주" if re.match(r"(동|서|남|북|광산)구$", address.split(" ")[1]) else "전남"
    return next((s for s in SIDO if first.startswith(s)), "")


def meters(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def terminals():
    """TAGO 터미널 [ID, 이름, cityName(시외만), 고속·시외]"""
    if NAMES.exists():
        return json.loads(NAMES.read_text(encoding="utf-8"))
    q = urllib.parse.quote(urllib.parse.unquote(prop("TAGO_SERVICE_KEY")), safe="")   # 이미 인코딩된 키도 됨
    out, seen = [], set()
    for path, kind in (("ExpBusInfo/GetExpBusTrminlList", "고속"), ("SuburbsBusInfo/GetSuberbsBusTrminlList", "시외")):
        for page in range(1, 6):
            url = f"https://apis.data.go.kr/1613000/{path}?serviceKey={q}&_type=json&numOfRows=1000&pageNo={page}"
            for wait in (2, 5, 10, None):                         # 가끔 빈 답·시간 초과
                try:
                    with urllib.request.urlopen(url, timeout=30) as r:
                        body = json.loads(r.read().decode("utf-8"))["response"]["body"]
                    break
                except (ValueError, KeyError, OSError) as e:
                    if wait is None:
                        raise SystemExit(f"TAGO 터미널 목록을 못 받음: {type(e).__name__}")
                    time.sleep(wait)
            items = (body.get("items") or {}).get("item") or []
            items = [items] if isinstance(items, dict) else items
            for i in items:
                if i["terminalId"] not in seen:
                    seen.add(i["terminalId"])
                    out.append([i["terminalId"], str(i["terminalNm"]).strip(), str(i.get("cityName") or ""), kind])
            if len(items) < 1000:
                break
    NAMES.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def gtfs_stops():
    """GTFS 의 시외·고속 노선(route_id BR_ACC3_…)이 서는 정류장 [이름, 시·도, 위도, 경도, 고속·시외·"", 시군]"""
    if not STOPS.exists():
        trips = set()
        with open(GTFS / "trips.txt", encoding="utf-8-sig", newline="") as f:
            for t in csv.DictReader(f):
                if t["route_id"].startswith("BR_ACC3_"):
                    trips.add(t["trip_id"])
        ids = set()
        with open(GTFS / "stop_times.txt", encoding="utf-8-sig", newline="") as f:
            r = csv.reader(f)
            head = next(r)
            ti, si = head.index("trip_id"), head.index("stop_id")
            ids = {x[si] for x in r if x[ti] in trips}
        with open(GTFS / "stops.txt", encoding="utf-8-sig", newline="") as f, open(STOPS, "w", encoding="utf-8", newline="\n") as g:
            for s in csv.DictReader(f):
                if s["stop_id"] in ids:
                    g.write("\t".join((s["stop_id"], s["stop_name"], s["stop_lat"], s["stop_lon"])) + "\n")
    out = []
    for line in STOPS.read_text(encoding="utf-8").splitlines():
        _, name, lat, lng = line.split("\t")
        m = re.search(r"\[(.*?)\]$", name)
        kind = re.search(r"<(.*?)>", name)
        out.append((re.sub(r"<.*?>|\[.*?\]", "", name).strip(), CITY.get(m.group(1) if m else name, ""), float(lat), float(lng), kind.group(1) if kind else "",
                    re.sub(r"\(.*", "", m.group(1)) if m else name))
    return out


def norm(name: str) -> str:
    """이름 비교용: 괄호·띄어쓰기·터미널을 뜻하는 말을 뺌"""
    s = re.sub(r"\(.*?\)|\s", "", name)
    t = re.sub(r"(종합|공용|공영|시외|고속|여객|자동차|간이|버스|환승|터미널|정류소|정류장)+$", "", s)
    return t or s


def band(tid: str) -> str:
    """같은 지역끼리 모인 번호대: 고속 NAEK + 첫 자리"""
    return tid[:5]


def is_terminal(p):
    return "터미널" in p["category"].split(">")[-1] and "정류장" not in p["category"].split(">")[-1]


def search(name: str):
    """브이월드 장소 중 버스터미널·정류장 분류이고 이름이 [name] 으로 시작하는 곳. 시내버스 정류장(…입구·앞)은 뺌"""
    base, got = norm(name), {}
    for q in (f"{base} 터미널", f"{base} 버스터미널", f"{base} 정류소", f"{base} 버스정류장"):
        for p in vworld.places(q):
            if "버스터미널/정류장" in p["category"] and norm(p["title"]) == base:
                got[(p["title"], round(p["lat"], 5), round(p["lng"], 5))] = p
    return [dict(p, region=region_of(p["addr"])) for p in got.values()]


def main():
    old = {}
    if "--check" in sys.argv:
        for line in Path(sys.argv[sys.argv.index("--check") + 1]).read_text(encoding="utf-8").splitlines():
            r = line.split("\t")
            old[r[0]] = r
    # 앱·웹이 쓰는 터미널(지금 파일의 ID)만. TAGO 목록 전체는 시내 정류장까지 3천 곳이 넘어(2026-12) 다 넣지 않음
    names = {r[0]: r for r in terminals()}
    lines = [x.split("\t") for x in OUT.read_text(encoding="utf-8").splitlines() if x]
    filled = [l for l in lines if len(l) >= 6]                  # build_coach_stops.py 가 GTFS 정류장으로 채운 줄은 그대로 둠
    rows = [names.get(l[0]) or [l[0], l[1], "", "고속" if l[0].startswith("NAEK") else "시외"] for l in lines if len(l) < 6]
    rows = [r for r in rows if not JUNK.search(r[1]) and r[0] not in GONE]
    stops = gtfs_stops()
    by = collections.defaultdict(list)
    for s in stops:
        by[norm(s[0])].append(s)
    # 고속 번호대마다 시·도: 시·도가 하나뿐인 이름으로 셈 (같은 이름이 여러 곳일 때 고르려고)
    vote = collections.defaultdict(collections.Counter)
    for tid, name, city, _ in rows:
        found = {s[1] for s in by.get(norm(name), [])}
        if tid.startswith("NAEK") and len(found) == 1:
            vote[band(tid)][found.pop()] += 1
    left = sorted({r[1] for r in rows if r[0] not in ALIAS})
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        found = dict(zip(left, ex.map(search, left)))
        list(ex.map(vworld.places, sorted({a[2:].split("@")[0] for a in ALIAS.values() if a.startswith("p:")})))   # 미리 받아 둠
    out, how = [], collections.Counter()
    for tid, name, city, kind in rows:
        if re.search("시외|고속", name):
            kind = re.search("시외|고속", name).group(0)
        c = vote[band(tid)]
        total = sum(c.values()) or 1
        zone = zip_region(tid) or region_of(city)
        ok = {zone} if zone else {k for k, v in c.items() if v / total > 0.03}
        pos, alias, gs, vs = None, ALIAS.get(tid, ""), [], []
        if alias.startswith("p:"):
            q, town = alias[2:].split("@")
            same = lambda p: p["title"].replace(" ", "")
            ps = [p for p in vworld.places(q) if town in p["addr"] and q in same(p)]
            ps.sort(key=lambda p: (same(p) != q, not re.search("정류장|철도|대학교|행정|공원", p["category"]), len(p["title"]), p["title"], p["lat"]))
            if ps:
                pos = (ps[0]["lat"], ps[0]["lng"], region_of(ps[0]["addr"]), "브이월드 장소")
        elif alias.startswith("c:"):      # 자리를 적어 둔 곳 (새로 생겨 GTFS·브이월드 장소에 없음)
            at, sido = alias[2:].split("@")
            pos = (*map(float, at.split(",")), sido, "적어 둔 자리")
        elif alias.startswith("g:"):
            q, town = alias[2:].split("@")
            gs = [s for s in stops if s[0] == q and s[5] == town]
            vs = search(q)
        elif not alias:
            gs = [s for s in by.get(norm(name), []) if s[1] in ok]
            vs = [p for p in found[name] if p["region"] in ok]
        if gs:
            gs.sort(key=lambda s: (s[4] != kind and s[4] != "", -c[s[1]]))
            s = gs[0]
            near = sorted((p for p in vs if is_terminal(p) and meters((p["lat"], p["lng"]), s[2:4]) < 700),
                          key=lambda p: (kind not in p["category"] and kind not in p["title"], meters((p["lat"], p["lng"]), s[2:4])))
            pos = (near[0]["lat"], near[0]["lng"], s[1], "GTFS+브이월드") if near else (s[2], s[3], s[1], "GTFS")
        elif vs:
            vs.sort(key=lambda p: (not is_terminal(p), kind not in p["category"], -c[p["region"]], p["title"], p["lat"]))
            if is_terminal(vs[0]) or max(meters((vs[0]["lat"], vs[0]["lng"]), (p["lat"], p["lng"])) for p in vs) < 2000:
                pos = (vs[0]["lat"], vs[0]["lng"], vs[0]["region"], "브이월드")   # 정류장뿐이면 한곳에 모여 있을 때만
        if pos and zone and pos[2] != zone:
            print("시·도가 우편번호와 다름, 비움:", tid, name, pos, zone)
            pos = None
        how[pos[3] if pos else "없음"] += 1
        region = pos[2] if pos else alias[1:] if alias.startswith("-") else zone or (c.most_common(1)[0][0] if c else "")
        out.append([tid, name, region, f"{pos[0]:.6f}" if pos else "", f"{pos[1]:.6f}" if pos else ""])
        o = old.get(tid)
        if old and not pos:
            print("없음", tid, name, region, "| 예전", o and o[2:])
        elif o and o[3]:
            d = meters(pos[:2], (float(o[3]), float(o[4])))
            if d > 800 or o[2] != region:
                print(f"다름 {d / 1000:.1f}km", tid, name, region, pos[3], f"{pos[0]:.5f},{pos[1]:.5f}", "| 예전", o[2:])
    if "--dry" not in sys.argv:
        OUT.write_text("\n".join("\t".join(r) for r in out + filled) + "\n", encoding="utf-8", newline="\n")
    print(len(out), "개 터미널", dict(how), {k: dict(v.most_common(4)) for k, v in vote.items() if k.startswith("NAEK")})


if __name__ == "__main__":
    main()
