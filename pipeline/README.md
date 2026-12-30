# 정류장·노선 데이터 자동 갱신 (집 PC 예약 작업 → GitHub Release)

집 PC(윈도우)의 예약 작업이 `pipeline/pc/data_job.py` 로 공공 자료를 만들어 Release `data-latest` 에 올린다.
앱은 와이파이에서 하루 한 번 `https://github.com/eunho3023/TagoHub/releases/download/data-latest/manifest.json` 을 확인해 새 버전이면 받는다.
(공공데이터포털이 해외 서버인 깃허브 기본 러너를 막을 때가 있고 UTIC 은 등록한 IP 에서만 답해서 집에서 돈다)

| 예약 작업 | 언제 | 하는 일 |
|---|---|---|
| TagoHub 지도 정보 | 10분마다 | 돌발·재난·CCTV 목록 (`ov_*`) |
| TagoHub 열차 지연 | 매일 05:30 | 최근 2주 평균 지연 (`train_delays.json.gz`) |
| TagoHub 전국 자료 | 일요일 20:00 | 정류장·노선 자료, 전국 노선 길 (실패하면 다음 날 20:00 에 이어서, 한 주 3번까지) |

공개 저장소의 자체 러너는 남이 보낸 PR 의 코드가 PC 에서 돌 수 있어서 이 PC 에는 러너를 두지 않는다 (main 에 합쳐진 코드만 돌림).
예전 노트북 러너의 작업(`main.yml`·`overlays.yml`·`train-delays.yml`)은 손으로 돌리는 예비로만 남겨 둠.

## PC 에 한 번 설치

Python·Git·GitHub CLI(로그인)와 저장소 루트의 `local.properties`(키)가 있으면 됨. 관리자 권한은 필요 없음.

    powershell -ExecutionPolicy Bypass -File pipeline\pc\install-data-jobs.ps1 -NodeLink <NODELINKDATA.zip> -Centerlines <도로중심선 폴더>

- 사용자 폴더의 `TagoHub-data` 에 저장소 사본·받은 응답(`cache`)·기록(`logs`)을 둠. 작업 폴더와 따로라 고치는 중인 코드가 섞이지 않음
- 전원 연결 시 **절전 안 함**, 로그인된 상태여야 함. 꺼져 있어 놓친 차례는 켜지면 바로 함
- 멈추거나 오래 못 올리면 `home-pc-watch.yml` 이 이슈로 알림

## 시험

    python pipeline/test_build_data.py     # 가짜·실제 응답으로 해석·저장·압축까지 (인터넷 없이)

## 인천·대구 노선 길 (1년에 몇 번, 손으로)

    python pipeline/build_incheon_shapes.py --nodelink NODELINKDATA.zip   # → app/src/main/assets/bus_route_shapes_ic.tsv
    python pipeline/build_daegu_shapes.py --nodelink NODELINKDATA.zip     # → app/src/main/assets/bus_route_shapes_dg.tsv
    python pipeline/test_build_incheon_shapes.py
    python pipeline/test_build_daegu_shapes.py

- 인천시 노드현황·링크현황은 공공데이터포털에서 키 없이 받음. `NODELINKDATA.zip`(약 250MB)은 국가교통정보센터
  https://www.its.go.kr/nodelink/nodelinkRef 의 최신 파일을 받아 줌 (없으면 교차로 사이 직선)
- 웹 자료(`build_web_data.py`)가 이 파일을 shapes/ 에 넣고, 앱·웹·서버는 정류장과 맞을 때만 씀

## 새 고속도로가 열렸을 때

국가교통정보센터 표준노드링크 새 판(https://www.its.go.kr/opendata/opendataList?service=nodelink)에 그 길이 들어왔는지 보고, 들어왔으면:

    python pipeline/build_car_tiles.py --nodelink NODELINKDATA.zip --ngi 연속수치지도폴더 --out pipeline/cache/car    # 자동차 길찾기 (약 5분)
    python pipeline/build_ex_vds.py --nodelink NODELINKDATA.zip     # 도로공사 검지기 자리. 좌표가 비어 있는 새 노선은 BY_SHIFT 에 넣음
    python pipeline/build_ex_links.py --nodelink NODELINKDATA.zip --out pipeline/cache/ex_links.json    # 고속도로 소통 선
    python pipeline/build_new_roads.py --nodelink NODELINKDATA.zip  # 브이월드 배경 그림에 아직 없는 길을 직접 그림 (ROADS)
    python pipeline/test_new_roads.py

- 휴게소는 `rest_extra.tsv`, 졸음쉼터는 `build_drowsy_extra.py` 의 `BY_HAND`
- 브이월드 그림에 그 길이 나오면 `ROADS` 에서 빼고 다시 만듦. 웹과 앱이 같은 `new_roads.json` 을 받아 앱을 새로 낼 필요 없음

## 전국 노선 길 (자료 새로고침 때 자동)

    python pipeline/build_national_shapes.py --nodelink NODELINKDATA.zip --db pipeline/out/bus_stops.db --out bus_route_shapes_kr.tsv --centerlines 도로중심선폴더
    python pipeline/test_build_national_shapes.py

- 서울·경기·전주(공식 경로 API)·인천·대구·시외(F…)를 뺀 전국 노선을 표준노드링크 도로로 정류장 사이를 이어 만듦.
  정류장 사이 90% 이상을 도로로 잇고 도로 밖 직선이 60m 안, 정류장이 모두 선 가까이일 때만 저장 (나머지는 서버가 표준노드링크·OSRM 도로로)
- 매주 전국 자료 작업이 `-NodeLink` 로 준 파일로 돌려 Release `data-latest` 에 `bus_route_shapes_kr.tsv.gz` 로 올림 (약 40분).
  표준노드링크는 매달 새 파일을 그 자리에 바꿔 넣음
- 마을길: 표준노드링크는 큰길 위주라 시골 노선의 절반쯤을 못 이음. 국토지리정보원 국토정보플랫폼(map.ngii.go.kr)의
  연속수치지도 → 교통 → 도로중심선(`N3L_A0020000`)을 시도마다 받아 `-Centerlines` 로 준 폴더에 두면,
  표준노드링크로 못 이은 정류장 사이만 그것으로 이음 (폭 3m 넘는 길, 4m 안 되는 길은 멀게 침).
  처음 한 번 시도마다 줄인 `.cl` 파일을 같은 폴더에 만들고 다음부터 그것을 씀. 해마다 새 판으로 바꿔 넣음
- 도로중심선을 넣으면 메모리를 4GB 넘게 씀 (전국 약 1시간, 이 PC 에서 최대 4.4GB). 주간 실행은 지난 파일을 받아 `--keep` 으로 넘겨,
  이번에 못 그린 노선은 지난 길이 지금 정류장에 맞을 때(40m 안 95%) 그대로 둠 → 도로중심선 길을 잃지 않음
- 전주(JUB): 전주시 공식 노선 그림(`TAGO_SERVICE_KEY`)은 풍남문 회전교차로처럼 섬 한가운데를 곧게 가로지름. 그림에서
  표준노드링크·도로중심선 모두에서 12m 넘게 떨어진 짧은 구간(200m 안)만 표준노드링크의 방향 있는 도로로 다시 이어 같은 파일에 넣음
  (고친 곳이 있는 노선만, 약 230개). 다시 이은 길이 되돌아가거나 이쪽저쪽 오가거나 다른 차로로 건너뛰면 그 구간은 공식 그림 그대로.
  도로중심선이 있어야 함 (없으면 지난 파일의 전주 줄을 그대로) → 서버·앱·웹은 조각에 있으면 버스 위치 모양·공식 그림보다 먼저 씀
- 웹 자료(`build_web_data.py`)가 받아 shapes/ 에 넣고, 서버(`FILE_FIRST`)·웹·앱은 정류장과 맞을 때만 다른 모양보다 먼저 씀

## 지도 레이어 정보 저장본 (돌발·재난·CCTV 목록)

집 PC 의 예약 작업이 **10분마다** `pipeline/build_overlays.py` 를 돌려 공공 API(UTIC·ITS)에서 전국 데이터를 받아
`ov_*.gz` 파일로 Release `data-latest` 에 올린다. 앱은 지도를 움직일 때 공공 API 대신 이 파일을 읽고(`OverlaySnapshot`),
파일이 없거나 30분 넘게 오래됐으면 예전처럼 API 를 직접 부른다.

- 필요: `local.properties` 의 `UTIC_API_KEY`, `ITS_API_KEY`
- 로컬 시험: `python pipeline/build_overlays.py` (키는 local.properties 에서 읽음) → `pipeline/out_overlays/`
- 실시간 도착정보·영상은 저장본으로 못 만든다 (도착정보는 API, 영상은 `tools/cctv_proxy.py` 중계)

## 도보·자전거 길에 인도·자전거도로·육교 넣기 (`build_walk_paths.mjs`)

국토지리정보원 연속수치지형도(인도·자전거도로, 육교, 교량)를 걷기 도로망 조각(`cache/walk/walk`)에 더해 `cache/walk/walk_paths` 를 만든다. 원본은 그대로 두고, `deploy.ps1` 은 `walk_paths` 가 있으면 그것을 올린다.

- 실행 (약 4분): `node --max-old-space-size=9000 pipeline/build_walk_paths.mjs "<연속수치지형도 폴더>" --nodelink "<표준노드링크 NODELINKDATA.zip>"`
- 표준노드링크의 자동차 전용도로와 겹치는 길은 뺀다. 인도 표시 없는 터널·지하차도는 남기되 표시해 두고 길찾기에서 3배 멀게 친다 (2026-12-30)
- 도로중심선이 다리 가운데나 끝에서 끊긴 곳은 표준노드링크의 교량을 따라 빈 곳만 잇는다 (이미 길이 있는 곳에는 겹쳐 넣지 않고, 터널·지하차도는 뺌). 다 만든 조각에 이것만 다시 하려면 `--bridges-only --out <조각 폴더>` (약 2분, 여러 번 돌려도 같음, 2026-12-31)
- 횡단보도·지하도는 전국 자료가 모자라 넣지 않는다
