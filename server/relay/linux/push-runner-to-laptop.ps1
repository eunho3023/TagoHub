# 이 PC 에서 Ubuntu 노트북으로 깃허브 러너를 보내 설치함 (지도 레이어 10분마다·정류장 자료 매주 작업을 노트북이 맡음)
#   powershell -ExecutionPolicy Bypass -File server\relay\linux\push-runner-to-laptop.ps1 -Addr 192.168.0.26 -User tabolkka
# 등록 토큰은 이 PC 의 gh(GitHub CLI, 저장소 관리자 로그인)로 받아 노트북으로만 보냄 (화면에 안 보임, 1시간 유효, 설치 뒤 지움)
# 비밀번호를 세 번 물어요: 파일 보내기(노트북 로그인), 접속(노트북 로그인), sudo(같은 비밀번호)
param(
    [Parameter(Mandatory = $true)][string]$Addr,
    [Parameter(Mandatory = $true)][string]$User
)
$ErrorActionPreference = 'Stop'
$sshOpt = @('-o', 'StrictHostKeyChecking=accept-new')
$here = $PSScriptRoot

$token = (& gh api -X POST repos/eunho3023/TagoHub/actions/runners/registration-token --jq .token)
if ($LASTEXITCODE -ne 0 -or -not $token) { throw '러너 등록 토큰을 받지 못했어요. 이 PC 에서 gh auth status 로 GitHub 로그인을 확인해 주세요' }

$tmp = Join-Path $env:TEMP 'tagohub-runner'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
$text = [IO.File]::ReadAllText((Join-Path $here 'install-runner.sh'), [Text.Encoding]::UTF8) -replace "`r`n", "`n"
[IO.File]::WriteAllText((Join-Path $tmp 'install-runner.sh'), $text, $utf8)
[IO.File]::WriteAllText((Join-Path $tmp 'runner.token'), $token, $utf8)
$token = $null

try {
    Write-Host "1/2 노트북($Addr)으로 파일 보내는 중... (노트북 비밀번호)"
    & scp -r @sshOpt $tmp "${User}@${Addr}:"
    if ($LASTEXITCODE -ne 0) { throw '파일을 보내지 못했어요. 노트북 주소·아이디·비밀번호와 SSH 가 켜져 있는지 확인해 주세요' }
} finally {
    Remove-Item $tmp -Recurse -Force   # 토큰이 든 임시 파일은 바로 지움
}

Write-Host '2/2 노트북에서 설치하는 중... (노트북 비밀번호 → sudo 비밀번호)'
& ssh -t @sshOpt "${User}@${Addr}" 'sudo bash ~/tagohub-runner/install-runner.sh; rm -f ~/tagohub-runner/runner.token'
if ($LASTEXITCODE -ne 0) { throw '설치 중 문제가 있었어요. 위 메시지를 확인해 주세요' }
