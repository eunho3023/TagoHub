#!/usr/bin/env bash
# 지도 레이어 저장본을 노트북 러너에서 10분마다 받아 올림 (.github/workflows/overlays.yml)
# 왜 반복하나: GitHub 는 "10분마다" 예약을 실제로는 4~6시간에 한 번만 시작함 (2026-12-20 실행 기록 확인).
#   앱은 30분 넘은 저장본을 쓰지 않아서, 한 번 받고 끝나면 대부분의 시간 동안 저장본이 쓸모없었음.
#   그래서 한 번 시작하면 LOOP_MIN(기본 8시간) 동안 10분마다 반복. 그 사이 온 예약은 대기했다가(concurrency) 바로 이어받음.
# 노트북 러너는 하나라서, 다른 작업(주간 자료·열차 지연)이 대기 중이면 반복을 멈추고 비켜 줌.
set -uo pipefail
LOOP_MIN="${LOOP_MIN:-480}"
EVERY_SEC="${EVERY_SEC:-600}"
OTHERS="main.yml train-delays.yml"
end=$(( $(date +%s) + LOOP_MIN * 60 ))
round=0

others_waiting() {
  for wf in $OTHERS; do
    n=$(gh run list --workflow "$wf" --status queued --limit 1 --json databaseId -q 'length' 2>/dev/null || echo 0)
    [ "${n:-0}" -gt 0 ] && { echo "$wf"; return 0; }
  done
  return 1
}

gh release view data-latest >/dev/null 2>&1 || gh release create data-latest --title "TagoHub stop and route data" --notes "Auto-updated by pipeline/build_data.py" --latest=false
while :; do
  round=$((round + 1))
  start=$(date +%s)
  echo "── $round번째 ($(TZ=Asia/Seoul date +%H:%M) 한국 시간)"
  if python pipeline/build_overlays.py; then
    gh release upload data-latest pipeline/out_overlays/* --clobber && head -c 300 pipeline/out_overlays/ov_meta.json && echo \
      || echo "::warning::올리기 실패 ($round번째), 다음 차례에 다시"
  else
    echo "::warning::레이어 정보 받기 실패 ($round번째), 다음 차례에 다시"
  fi
  [ "$(date +%s)" -ge "$end" ] && { echo "반복 시간($LOOP_MIN분) 끝"; break; }
  if w=$(others_waiting); then echo "다른 작업($w)이 기다려서 비켜 줌"; break; fi
  left=$(( EVERY_SEC - ($(date +%s) - start) ))
  [ "$left" -gt 0 ] && sleep "$left"
done
