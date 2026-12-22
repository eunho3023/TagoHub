# 정류장·노선 데이터 자동 갱신 (집 PC 러너 → GitHub Release)

깃허브 Actions 에서 '정류장·노선 데이터 갱신'을 실행하면, **집 PC(윈도우)에 설치한 깃허브 러너**가 `pipeline/build_data.py` 를 돌려
앱의 정류장·노선 데이터를 새로 만들고 Release `data-latest` 에 `bus_stops.db.gz` + `manifest.json` 을 올린다.
앱은 와이파이에서 하루 한 번 `https://github.com/eunho3023/TagoHub/releases/download/data-latest/manifest.json` 을 확인해 새 버전이면 받는다.
(공공데이터포털이 해외 서버인 깃허브 기본 러너를 막을 때가 있어서 한국에 있는 집 PC 에서 돈다)

## PC 에 한 번 설치

1. **Python 3.12** (python.org) — 설치 첫 화면에서 **Add python.exe to PATH** 체크 → **Customize installation** → **Install Python for all users** 체크
   (러너가 윈도우 서비스(NETWORK SERVICE 계정)로 돌아서, '나만 설치'로 깔면 Python 을 못 찾음)
2. **Git for Windows** (git-scm.com, 기본값으로 설치) — 러너가 저장소를 내려받을 때 씀
3. **GitHub CLI** (cli.github.com, Windows MSI) — Release 에 파일 올릴 때 씀
4. **깃허브 러너**: 저장소 Settings → Actions → Runners → **New self-hosted runner** → **Windows / x64**
   - **PowerShell 을 관리자 권한으로** 열고 화면의 명령을 차례로 복사·붙여넣기 (Download → Configure)
   - `config.cmd` 질문은 Enter(기본값)로 넘기다가 **Would you like to run the runner as service? → Y**
   - 끝나면 Settings → Actions → Runners 에 러너가 **Idle**(초록)로 보임. PC 를 켜면 자동으로 대기 상태가 됨
5. PC 설정 → 시스템 → 전원: 전원 연결 시 **절전 안 함** (수집 중 잠들면 멈춤 — 멈춰도 받은 것은 저장되고 다음 실행이 이어 받음)

## 실행

- Actions → '정류장·노선 데이터 갱신' → **Run workflow** (휴대폰으로 눌러도 됨, PC 만 켜져 있으면)
- 자동: 매주 **일요일 20:00**. PC 가 꺼져 있으면 켜질 때까지 최대 24시간 기다림. 시간은 `.github/workflows/main.yml` 의 `cron` 에서 바꿈
  (UTC 기준 — 한국 시간에서 9시간을 뺌. 예: 월 07:00 → `"0 22 * * 0"`)
- 받은 응답은 러너 작업 폴더 바깥 `tagohub-cache` 에 계속 쌓여 다음 실행이 이어 받음 (노선 목록 1일, 정류장·정보 7일)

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

## 전국 노선 길 (자료 새로고침 때 자동)

    python pipeline/build_national_shapes.py --nodelink NODELINKDATA.zip --db pipeline/out/bus_stops.db --out bus_route_shapes_kr.tsv --centerlines 도로중심선폴더
    python pipeline/test_build_national_shapes.py

- 서울·경기·전주(공식 경로 API)·인천·대구·시외(F…)를 뺀 전국 노선을 표준노드링크 도로로 정류장 사이를 이어 만듦.
  정류장 사이 90% 이상을 도로로 잇고 도로 밖 직선이 60m 안, 정류장이 모두 선 가까이일 때만 저장 (나머지는 서버가 표준노드링크·OSRM 도로로)
- `main.yml` 이 `_work\tagohub-cache\NODELINKDATA.zip` 이 있으면 돌려 Release `data-latest` 에 `bus_route_shapes_kr.tsv.gz` 로 올림 (약 40분).
  표준노드링크는 매달 새 파일을 그 자리에 바꿔 넣음
- 마을길: 표준노드링크는 큰길 위주라 시골 노선의 절반쯤을 못 이음. 국토지리정보원 국토정보플랫폼(map.ngii.go.kr)의
  연속수치지도 → 교통 → 도로중심선(`N3L_A0020000`)을 시도마다 받아 `_work\tagohub-cache\centerlines\` 에 두면,
  표준노드링크로 못 이은 정류장 사이만 그것으로 이음 (폭 3m 넘는 길, 4m 안 되는 길은 멀게 침).
  처음 한 번 시도마다 줄인 `.cl` 파일을 같은 폴더에 만들고 다음부터 그것을 씀. 해마다 새 판으로 바꿔 넣음
- 도로중심선을 넣으면 메모리를 4GB 넘게 씀 (전국 약 1시간, 이 PC 에서 최대 4.4GB). 노트북 러너(4GB)에는 두지 않고
  큰 PC 에서 `--centerlines` 로 돌린 파일을 Release 에 올림. 주간 실행은 그 파일을 받아 `--keep` 으로 넘겨,
  이번에 못 그린 노선은 지난 길이 지금 정류장에 맞을 때(40m 안 95%) 그대로 둠 → 도로중심선 길을 잃지 않음
- 전주(JUB): 전주시 공식 노선 그림(`TAGO_SERVICE_KEY`)은 풍남문 회전교차로처럼 섬 한가운데를 곧게 가로지름. 그림에서
  표준노드링크·도로중심선 모두에서 12m 넘게 떨어진 짧은 구간(200m 안)만 표준노드링크의 방향 있는 도로로 다시 이어 같은 파일에 넣음
  (고친 곳이 있는 노선만, 약 230개). 다시 이은 길이 되돌아가거나 이쪽저쪽 오가거나 다른 차로로 건너뛰면 그 구간은 공식 그림 그대로.
  도로중심선이 있어야 함 (없으면 지난 파일의 전주 줄을 그대로) → 서버·앱·웹은 조각에 있으면 버스 위치 모양·공식 그림보다 먼저 씀
- 웹 자료(`build_web_data.py`)가 받아 shapes/ 에 넣고, 서버(`FILE_FIRST`)·웹·앱은 정류장과 맞을 때만 다른 모양보다 먼저 씀

## 지도 레이어 정보 저장본 (돌발·재난·CCTV 목록)

`.github/workflows/overlays.yml` 이 **10분마다** `pipeline/build_overlays.py` 를 돌려 공공 API(UTIC·ITS)에서 전국 데이터를 받아
`ov_*.gz` 파일로 Release `data-latest` 에 올린다. 앱은 지도를 움직일 때 공공 API 대신 이 파일을 읽고(`OverlaySnapshot`),
파일이 없거나 30분 넘게 오래됐으면 예전처럼 API 를 직접 부른다.

- 필요: 저장소 Settings → Secrets and variables → Actions 에 `UTIC_API_KEY`, `ITS_API_KEY` 추가 (local.properties 와 같은 값)
- 로컬 시험: `python pipeline/build_overlays.py` (키는 local.properties 에서 읽음) → `pipeline/out_overlays/`
- 실시간 도착정보·영상은 저장본으로 못 만든다 (도착정보는 API, 영상은 `tools/cctv_proxy.py` 중계)

## 도보·자전거 길에 인도·자전거도로·육교 넣기 (`build_walk_paths.mjs`)

국토지리정보원 연속수치지형도(인도·자전거도로, 육교, 교량)를 걷기 도로망 조각(`cache/walk/walk`)에 더해 `cache/walk/walk_paths` 를 만든다. 원본은 그대로 두고, `deploy.ps1` 은 `walk_paths` 가 있으면 그것을 올린다.

- 실행 (약 2분): `node --max-old-space-size=10000 pipeline/build_walk_paths.mjs "<연속수치지형도 폴더>"`
- 횡단보도·지하도는 전국 자료가 모자라 넣지 않는다
