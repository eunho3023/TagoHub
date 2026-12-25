#!/usr/bin/env bash
# 집 PC(국내 중계 + 자료 만들기 pipeline/pc/data_job.py)가 멈췄는지 확인하고, 멈췄으면 GitHub 이슈를 열어 알림 (.github/workflows/home-pc-watch.yml)
# 저장소 주인에게는 GitHub 가 새 이슈·닫힘을 이메일(과 GitHub 앱 알림)로 보냄. 다시 정상이면 이슈에 한 줄 남기고 닫음.
#   - 중계: https://tabolkka.pages.dev/w/relay/status 의 on (PC 가 15분 넘게 주소를 안 알리면 false, src/krrelay.js)
#   - 자료: Release(data-latest)에 올린 지 오래됐는지 — 지도 정보(10분마다) 1시간, 열차 지연(매일 05:30) 30시간,
#     전국 자료(매주 일요일 20:00) 180시간 = 다음 일요일 것이 월요일 아침까지 안 올라오면
# 무선이 약해 잠깐 끊기는 것은 알리지 않게, 문제가 보이면 5분 뒤 한 번 더 보고 그때도 문제일 때만 이슈를 엶.
# DRY_RUN=1 이면 판단만 출력 (이슈는 건드리지 않음)
set -uo pipefail
REPO="${REPO:-${GITHUB_REPOSITORY:-eunho3023/TagoHub}}"
SITE="${SITE:-https://tabolkka.pages.dev}"
LABEL="집PC-알림"
RECHECK_SEC="${RECHECK_SEC:-300}"

check() {
  problems=()
  relay=$(curl -s -m 20 "$SITE/w/relay/status" || echo '{}')
  on=$(echo "$relay" | grep -o '"on":[a-z]*' | cut -d: -f2)
  on=${on:-unknown}
  if [ "$on" = "false" ]; then problems+=("국내 중계가 꺼져 있어요 (집 PC 가 15분 넘게 연락 없음)"); fi
  if [ "$on" = "unknown" ]; then problems+=("중계 상태를 확인하지 못했어요 (사이트 응답: $(echo "$relay" | head -c 120))"); fi
  ages=""
  assets=$(gh release view data-latest -R "$REPO" --json assets -q '.assets[] | "\(.name) \(.updatedAt)"' 2>/dev/null || echo "")
  if [ -z "$assets" ]; then echo "올린 자료의 시각을 확인하지 못해 건너뜀"; fi
  while read -r name max label; do
    at=$(echo "$assets" | awk -v n="$name" '$1==n{print $2}')
    [ -z "$at" ] && continue
    m=$(( ( $(date -u +%s) - $(date -u -d "$at" +%s) ) / 60 ))
    ages="$ages · $label ${m}분 전"
    [ "$m" -gt "$max" ] && problems+=("$label: $((m / 60))시간 $((m % 60))분째 새로 못 올렸어요")
  done <<< "ov_meta.json 60 지도 정보
train_delays.json.gz 1800 열차 지연
manifest.json 10800 전국 자료"
  echo "중계 on=$on$ages"
}

check
if [ ${#problems[@]} -gt 0 ] && [ "$RECHECK_SEC" -gt 0 ]; then
  echo "문제가 보여 ${RECHECK_SEC}초 뒤 다시 확인: ${problems[*]}"
  sleep "$RECHECK_SEC"
  check
fi

open=$(gh issue list -R "$REPO" --label "$LABEL" --state open --limit 1 --json number -q '.[0].number' 2>/dev/null || echo "")
now_kst=$(TZ=Asia/Seoul date "+%Y-%m-%d %H:%M")

# 지도 자료 한 항목만 계속 실패하는 것 (2026-12-22: 경찰청 안전정보가 3주 동안 실패했는데 나머지가 성공해서 아무도 몰랐음).
# 저장본 묶음을 마지막으로 만든 때보다 [한도] 넘게 뒤처진 항목이 있으면 따로 이슈를 엶. PC 가 꺼져 묶음 전체가 멈춘 것은 위에서 봄
DATA_LABEL="자료-알림"
# 도로 자료가 옛것에서 멈춘 것 (2026-12-24 도로공사 정체가 두 시간 전에서 멈췄는데 알림이 없었음): 사이트 점검(/w/health, 30분마다)에서 1시간 넘게 고장이면 같은 이슈에
# 점검표를 못 읽으면(road_ok=0) 열려 있는 이슈를 닫지 않음. 국가교통정보센터는 국내 중계로만 닿으므로 중계가 켜져 있을 때만 봄
road_ok=0
road=""
health=$(curl -sf -m 30 "$SITE/w/health" || echo "")
if echo "$health" | jq -e '.now and any(.checks[]?; .name == "ex_flow")' >/dev/null 2>&1; then road_ok=1; fi
[ "$road_ok" = "1" ] && road=$(echo "$health" | jq -r --arg on "$on" '.now as $n | .checks[]? | select((.name == "ex_flow" or .name == "ex_jam" or (.name == "its_flow" and $on == "true")) and .ok == false and .failSince != null and ($n - .failSince) > 3600000) | "- \(.label): \(.msg)"' 2>/dev/null || echo "")
[ "$road_ok" = "0" ] && echo "점검표(/w/health)를 읽지 못함"
# 중계가 꺼져 국가교통정보센터를 못 본 동안에는 나아진 것이 아니므로 이슈를 닫지 않음
[ "$on" = "true" ] || road_ok=0
echo "멈춘 도로 자료: ${road:-없음}"
META="${META:-https://github.com/$REPO/releases/download/data-latest/ov_meta.json}"
if meta=$(curl -sfL -m 30 "$META") && old=$(echo "$meta" | jq -r '.generated as $g | .updated | to_entries[]
    | (if .key == "ov_utic_safety.json" or .key == "ov_safety_zones.json" then 48 else 12 end) as $max
    | (($g - .value) / 3600 | floor) as $h | select($h > $max) | "- \(.key): \($h)시간째 새로 못 만듦"'); then
  data_open=$(gh issue list -R "$REPO" --label "$DATA_LABEL" --state open --limit 1 --json number -q '.[0].number' 2>/dev/null || echo "")
  old=$(printf '%s\n%s\n' "$old" "$road" | sed '/^$/d')
  echo "뒤처진 자료: ${old:-없음}"
  if [ "${DRY_RUN:-0}" = "1" ]; then :
  elif [ -n "$old" ] && [ -z "$data_open" ]; then
    gh label create "$DATA_LABEL" -R "$REPO" --color FBCA04 --description "지도 자료 한 항목이 계속 실패할 때 자동으로 열림" 2>/dev/null || true
    gh issue create -R "$REPO" --title "지도 자료 확인 필요: 새로 만들지 못하는 항목이 있어요" --label "$DATA_LABEL" --body "$now_kst (한국 시간) 확인

$old

제공처의 자료 모양이나 인증키가 바뀌었을 수 있어요. 집 PC 의 TagoHub-data/logs 에서 FAIL 줄을 보세요. 다시 만들어지면 이 이슈는 자동으로 닫혀요."
  elif [ -z "$old" ] && [ -n "$data_open" ] && [ "$road_ok" = "1" ]; then
    gh issue close "$data_open" -R "$REPO" --comment "$now_kst (한국 시간) 모든 항목이 다시 만들어지고 있어요."
  fi
else
  echo "저장본 시각(ov_meta.json)을 확인하지 못해 건너뜀"
fi

if [ ${#problems[@]} -gt 0 ]; then
  body="$now_kst (한국 시간) 확인 결과 집 PC 의 작업이 멈춘 것 같아요.

$(printf -- '- %s\n' "${problems[@]}")

확인할 것
- 집 PC 가 켜져 있고 로그인돼 있는지, 인터넷이 되는지
- 예약 작업 'TagoHub 국내 중계'·'TagoHub 지도 정보'·'TagoHub 열차 지연'·'TagoHub 전국 자료'
- 기록: 저장소의 \`server/relay/logs\`, 사용자 폴더의 \`TagoHub-data/logs\`

멈춘 동안에는 사이트가 국내 중계 없이 직접 묻거나 마지막에 받은 자료를 보여 줘요. 다시 정상이 되면 이 이슈는 자동으로 닫혀요. (.github/workflows/home-pc-watch.yml)"
  if [ -n "$open" ]; then echo "이미 열린 알림 이슈 #$open 이 있어 그대로 둠"; exit 0; fi
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "[DRY_RUN] 이슈를 열 것:"; echo "$body"; exit 0; fi
  gh label create "$LABEL" -R "$REPO" --color D93F0B --description "집 PC 중계·자료 만들기가 멈췄을 때 자동으로 열림" 2>/dev/null || true
  gh issue create -R "$REPO" --title "집 PC 확인 필요: 중계·자료 만들기가 멈췄어요" --label "$LABEL" --body "$body"
else
  echo "정상"
  if [ -n "$open" ]; then
    if [ "${DRY_RUN:-0}" = "1" ]; then echo "[DRY_RUN] 이슈 #$open 을 닫을 것"; exit 0; fi
    gh issue close "$open" -R "$REPO" --comment "$now_kst (한국 시간) 다시 정상이에요: 중계 켜짐, 자료가 제때 올라옴."
  fi
fi
