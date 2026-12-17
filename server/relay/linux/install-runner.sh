#!/usr/bin/env bash
# 깃허브 러너(GitHub Actions self-hosted runner)를 Ubuntu 노트북에 설치 (sudo 로 실행). 여러 번 실행해도 됨
#   push-runner-to-laptop.ps1 이 이 파일과 runner.token(등록 토큰, 1시간 유효)을 보내고 실행함
# 러너는 sudo 를 부른 계정(SUDO_USER)으로 서비스로 돎 → 켜지면 로그인 없이 지도 레이어(10분마다)·정류장 자료(매주) 작업을 맡음
set -euo pipefail
cd "$(dirname "$0")"
if [ "$(id -u)" -ne 0 ] || [ -z "${SUDO_USER:-}" ]; then echo "sudo bash install-runner.sh 로 실행해 주세요"; exit 1; fi
[ -f runner.token ] || { echo "runner.token 이 없어요 (push-runner-to-laptop.ps1 로 보내 주세요)"; exit 1; }
TOKEN="$(cat runner.token)"; rm -f runner.token   # 등록 토큰은 읽고 바로 지움
REPO_URL="https://github.com/eunho3023/TagoHub"
U="$SUDO_USER"
HOME_U="$(getent passwd "$U" | cut -d: -f6)"
DIR="$HOME_U/actions-runner"

echo "1/4 프로그램 설치 (Python, GitHub CLI, 러너에 필요한 라이브러리)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates tar git jq python3 python3-venv gh libicu-dev >/dev/null
echo "   $(python3 --version), gh $(gh --version | head -1 | awk '{print $3}')"

echo "2/4 러너 받기 ($DIR)"
VER="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')"
install -d -o "$U" -g "$U" "$DIR"
if [ ! -f "$DIR/.runner_version_$VER" ]; then
  curl -fsSL "https://github.com/actions/runner/releases/download/v$VER/actions-runner-linux-x64-$VER.tar.gz" | sudo -u "$U" tar xz -C "$DIR"
  sudo -u "$U" touch "$DIR/.runner_version_$VER"
fi
echo "   러너 $VER"

echo "3/4 저장소에 등록 (이름 tabolkka, 꼬리표 self-hosted·Linux·X64)"
cd "$DIR"
if [ -f .runner ]; then ./svc.sh stop >/dev/null 2>&1 || true; fi
sudo -u "$U" ./config.sh --unattended --replace --url "$REPO_URL" --token "$TOKEN" --name tabolkka --labels tagohub >/dev/null
unset TOKEN

echo "4/4 서비스로 켜기 (켜지면 로그인 없이 돎)"
./svc.sh install "$U" >/dev/null 2>&1 || true
./svc.sh start >/dev/null
sleep 5
if ./svc.sh status | grep -q "active (running)"; then echo "✅ 러너가 켜졌어요. GitHub 저장소 Settings → Actions → Runners 에 tabolkka 가 Idle 로 보이면 끝이에요"; else ./svc.sh status; exit 1; fi
