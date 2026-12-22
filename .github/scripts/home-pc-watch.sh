#!/usr/bin/env bash
# 집 노트북(국내 중계 + 자료 갱신 자체 러너)이 멈췄는지 확인하고, 멈췄으면 GitHub 이슈를 열어 알림 (.github/workflows/home-pc-watch.yml)
# 저장소 주인에게는 GitHub 가 새 이슈·닫힘을 이메일(과 GitHub 앱 알림)로 보냄. 다시 정상이면 이슈에 한 줄 남기고 닫음.
#   - 중계: https://tabolkka.pages.dev/w/relay/status 의 on (노트북이 15분 넘게 주소를 안 알리면 false, src/krrelay.js)
#   - 자체 러너: 노트북에서 도는 작업(overlays·main·train-delays)이 대기열에 30분 넘게 걸려 있으면 러너가 꺼진 것
#     (GitHub 가 10분 예약을 실제로는 몇 시간에 한 번만 돌려서 "마지막 성공 시각"으로는 알 수 없음, 2026-12-20 확인)
# 무선이 약해 잠깐 끊기는 것은 알리지 않게, 문제가 보이면 5분 뒤 한 번 더 보고 그때도 문제일 때만 이슈를 엶.
# DRY_RUN=1 이면 판단만 출력 (이슈는 건드리지 않음)
set -uo pipefail
REPO="${REPO:-${GITHUB_REPOSITORY:-eunho3023/TagoHub}}"
SITE="${SITE:-https://tabolkka.pages.dev}"
LABEL="집PC-알림"
MAX_QUEUE_MIN="${MAX_QUEUE_MIN:-30}"
SELF_HOSTED="overlays.yml main.yml train-delays.yml"
RECHECK_SEC="${RECHECK_SEC:-300}"

check() {
  problems=()
  relay=$(curl -s -m 20 "$SITE/w/relay/status" || echo '{}')
  on=$(echo "$relay" | grep -o '"on":[a-z]*' | cut -d: -f2)
  on=${on:-unknown}
  if [ "$on" = "false" ]; then problems+=("국내 중계가 꺼져 있어요 (노트북이 15분 넘게 연락 없음)"); fi
  if [ "$on" = "unknown" ]; then problems+=("중계 상태를 확인하지 못했어요 (사이트 응답: $(echo "$relay" | head -c 120))"); fi
  wait=0
  for wf in $SELF_HOSTED; do
    # 같은 작업이 노트북에서 돌고 있으면 대기는 정상 (overlays 는 8시간 반복하고 다음 예약이 기다렸다 이어받음)
    running=$(gh run list -R "$REPO" --workflow "$wf" --status in_progress --limit 1 --json databaseId -q 'length' 2>/dev/null || echo 0)
    [ "${running:-0}" -gt 0 ] && continue
    for t in $(gh run list -R "$REPO" --workflow "$wf" --status queued --limit 5 --json createdAt -q '.[].createdAt' 2>/dev/null); do
      m=$(( ( $(date -u +%s) - $(date -u -d "$t" +%s) ) / 60 ))
      [ "$m" -gt "$wait" ] && wait=$m
    done
  done
  if [ "$wait" -gt "$MAX_QUEUE_MIN" ]; then problems+=("노트북에서 돌 자료 갱신 작업이 ${wait}분째 대기 중이에요 (자체 러너가 꺼진 것 같아요)"); fi
  echo "중계 on=$on · 자체 러너 대기 가장 오래 ${wait}분"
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
# 저장본 묶음을 마지막으로 만든 때보다 [한도] 넘게 뒤처진 항목이 있으면 따로 이슈를 엶. 노트북이 꺼져 묶음 전체가 멈춘 것은 위에서 봄
DATA_LABEL="자료-알림"
META="${META:-https://github.com/$REPO/releases/download/data-latest/ov_meta.json}"
if meta=$(curl -sfL -m 30 "$META") && old=$(echo "$meta" | jq -r '.generated as $g | .updated | to_entries[]
    | (if .key == "ov_utic_safety.json" or .key == "ov_safety_zones.json" then 48 else 12 end) as $max
    | (($g - .value) / 3600 | floor) as $h | select($h > $max) | "- \(.key): \($h)시간째 새로 못 만듦"'); then
  data_open=$(gh issue list -R "$REPO" --label "$DATA_LABEL" --state open --limit 1 --json number -q '.[0].number' 2>/dev/null || echo "")
  echo "뒤처진 자료: ${old:-없음}"
  if [ "${DRY_RUN:-0}" = "1" ]; then :
  elif [ -n "$old" ] && [ -z "$data_open" ]; then
    gh label create "$DATA_LABEL" -R "$REPO" --color FBCA04 --description "지도 자료 한 항목이 계속 실패할 때 자동으로 열림" 2>/dev/null || true
    gh issue create -R "$REPO" --title "지도 자료 확인 필요: 새로 만들지 못하는 항목이 있어요" --label "$DATA_LABEL" --body "$now_kst (한국 시간) 확인

$old

제공처의 자료 모양이나 인증키가 바뀌었을 수 있어요. overlays 작업 기록에서 FAIL 줄을 보세요. 다시 만들어지면 이 이슈는 자동으로 닫혀요."
  elif [ -z "$old" ] && [ -n "$data_open" ]; then
    gh issue close "$data_open" -R "$REPO" --comment "$now_kst (한국 시간) 모든 항목이 다시 만들어지고 있어요."
  fi
else
  echo "저장본 시각(ov_meta.json)을 확인하지 못해 건너뜀"
fi

if [ ${#problems[@]} -gt 0 ]; then
  body="$now_kst (한국 시간) 확인 결과 집 노트북이 멈춘 것 같아요.

$(printf -- '- %s\n' "${problems[@]}")

확인할 것
- 노트북(192.168.0.26)이 켜져 있고 무선에 붙어 있는지
- \`systemctl status tabolkka-relay\` 와 GitHub 자체 러너(Settings → Actions → Runners)가 온라인인지

멈춘 동안에는 사이트가 국내 중계 없이 직접 묻거나 마지막에 받은 자료를 보여 줘요. 다시 정상이 되면 이 이슈는 자동으로 닫혀요. (.github/workflows/home-pc-watch.yml)"
  if [ -n "$open" ]; then echo "이미 열린 알림 이슈 #$open 이 있어 그대로 둠"; exit 0; fi
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "[DRY_RUN] 이슈를 열 것:"; echo "$body"; exit 0; fi
  gh label create "$LABEL" -R "$REPO" --color D93F0B --description "집 노트북 중계·자료 갱신이 멈췄을 때 자동으로 열림" 2>/dev/null || true
  gh issue create -R "$REPO" --title "집 노트북 확인 필요: 중계·자료 갱신이 멈췄어요" --label "$LABEL" --body "$body"
else
  echo "정상"
  if [ -n "$open" ]; then
    if [ "${DRY_RUN:-0}" = "1" ]; then echo "[DRY_RUN] 이슈 #$open 을 닫을 것"; exit 0; fi
    gh issue close "$open" -R "$REPO" --comment "$now_kst (한국 시간) 다시 정상이에요: 중계 켜짐, 노트북 작업 대기 없음."
  fi
fi
