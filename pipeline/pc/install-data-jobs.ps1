# 자료 만들기 세 가지를 이 PC 에 예약함 (data_job.py). 관리자 권한 없이 됨. 다시 돌리면 새 설정으로 바뀜
# 끄려면: 'TagoHub 지도 정보','TagoHub 열차 지연','TagoHub 전국 자료' | ForEach-Object { Unregister-ScheduledTask -TaskName $_ -Confirm:$false }
param(
  [string]$DataHome = (Join-Path $env:USERPROFILE 'TagoHub-data'),
  [string]$NodeLink = '',
  [string]$Centerlines = ''
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot | Split-Path -Parent
$keys = Join-Path $repo 'local.properties'
if (-not (Test-Path $keys)) { throw "local.properties 가 없어요: $keys" }
New-Item -ItemType Directory -Force $DataHome | Out-Null
$code = Join-Path $DataHome 'code'
if (-not (Test-Path (Join-Path $code '.git'))) { git clone -q --depth 1 --branch main https://github.com/eunho3023/TagoHub.git $code; if ($LASTEXITCODE) { throw '저장소를 받지 못했어요' } }
$venv = Join-Path $DataHome 'venv'
if (-not (Test-Path (Join-Path $venv 'Scripts\pythonw.exe'))) { py -3 -m venv $venv; if ($LASTEXITCODE) { throw 'Python 환경을 만들지 못했어요' } }
& (Join-Path $venv 'Scripts\python.exe') -m pip install -q --disable-pip-version-check -r (Join-Path $repo 'pipeline\requirements.txt')
if ($LASTEXITCODE) { throw '라이브러리를 설치하지 못했어요' }

$exe = Join-Path $venv 'Scripts\pythonw.exe'
$script = Join-Path $code 'pipeline\pc\data_job.py'
function Add-DataJob($name, $jobArgs, $triggers, $limit, $about) {
  $action = New-ScheduledTaskAction -Execute $exe -Argument "`"$script`" $jobArgs --keys `"$keys`"" -WorkingDirectory $DataHome
  # 꺼져 있어 놓친 차례는 켜지면 바로 (StartWhenAvailable)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit $limit -Priority 7
  Register-ScheduledTask -Force -TaskName $name -Action $action -Trigger $triggers -Settings $settings -Description $about | Out-Null
}
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 10)
Add-DataJob 'TagoHub 지도 정보' 'overlays' $every (New-TimeSpan -Minutes 30) '돌발·재난·CCTV 목록을 10분마다 만들어 올림'
Add-DataJob 'TagoHub 열차 지연' 'delays' (New-ScheduledTaskTrigger -Daily -At '05:30') (New-TimeSpan -Hours 1) '열차 최근 2주 평균 지연을 매일 만들어 올림'
$extra = 'weekly'
if ($NodeLink) { $extra += " --nodelink `"$NodeLink`"" }
if ($Centerlines) { $extra += " --centerlines `"$Centerlines`"" }
Add-DataJob 'TagoHub 전국 자료' $extra (New-ScheduledTaskTrigger -Daily -At '20:00') (New-TimeSpan -Hours 14) '매주 일요일 20:00 전국 정류장·노선 자료를 만들어 올림 (실패하면 다음 날 다시)'
Write-Host "예약했어요. 기록: $DataHome\logs"
