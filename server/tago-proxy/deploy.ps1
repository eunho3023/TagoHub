# 타볼까 배포 (Cloudflare Pages: 화면·자료·서버 코드). 브라우저 로그인 대신 Cloudflare API 토큰을 씀.
# 1) 비밀 값(앱 토큰, local.properties 의 API 키들)을 넣고  2) local.properties 에 서버 주소·앱 토큰을 적고  3) 타볼까를 올림.
# 예전 서버(workers.dev, tagohub-proxy)는 2026-11-22 뺐고 Cloudflare 에서도 지워짐 (2026-12-02 확인: 오류 1042)
# 다시 실행해도 됨: 앱 토큰은 local.properties 에 있으면 그대로 씀 (앱을 다시 빌드하지 않아도 되게).
# 키와 토큰은 화면에 보여 주지 않음. 공공데이터포털 키는 local.properties 의 TAGO_SERVICE_KEY 를 그대로 씀.
# npx 가 경고를 stderr 로 내도 멈추지 않게 (PowerShell 5.1 은 그것을 오류로 봄). 실패는 아래에서 직접 확인
# -SkipSecrets: 비밀 값은 지난 배포 때 넣은 그대로 두고 화면·자료·서버 코드만 올림
#   (2026-12-01 부터는 비밀 값을 한 번에 올리고 바뀌지 않았으면 저절로 건너뛰어서 거의 쓸 일 없음)
# -ForceSecrets: 바뀐 게 없어도 비밀 값을 다시 올림 (Cloudflare 화면에서 지웠거나 고쳤을 때)
# -NewToken: 저장해 둔 Cloudflare 토큰을 버리고 새로 붙여 넣음 (토큰을 바꿨을 때)
# Cloudflare 토큰은 처음 한 번만 붙여 넣으면 이 Windows 계정으로만 풀리게 잠가(DPAPI) %LOCALAPPDATA%\TagoHub\cf-token.dat 에 둠
param([switch]$SkipSecrets, [switch]$ForceSecrets, [switch]$NewToken)
$ErrorActionPreference = 'Continue'
# 끝나면(실패해도) 실행한 폴더로 돌아감. 예전엔 server\tago-proxy 에 남아서 같은 명령(.\server\tago-proxy\deploy.ps1)을
# 다시 치면 "인식되지 않습니다" 오류가 났음 (2026-12-07)
Push-Location $PSScriptRoot
try {
$props = Join-Path $PSScriptRoot '..\..\local.properties'
if (-not (Test-Path $props)) { throw 'local.properties 를 찾지 못했어요 (TagoHub 폴더에 있어야 함)' }

# 토큰: 환경 변수 → 저장해 둔 것(이 Windows 계정만 풀 수 있음) → 처음이면 붙여 넣기 (명령으로 치지 않아 기록에 안 남음)
$stateDir = Join-Path $env:LOCALAPPDATA 'TagoHub'
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory $stateDir | Out-Null }
$tokenFile = Join-Path $stateDir 'cf-token.dat'
function PlainOf($secure) { return [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)) }
if ($NewToken -and (Test-Path $tokenFile)) { Remove-Item $tokenFile -Force; Write-Host '저장해 둔 Cloudflare 토큰을 지웠어요. 새 토큰을 붙여 넣어 주세요.' }
$tokenSaved = $false
if (-not $env:CLOUDFLARE_API_TOKEN -and (Test-Path $tokenFile)) {
    try {
        $env:CLOUDFLARE_API_TOKEN = PlainOf ((Get-Content $tokenFile -Raw).Trim() | ConvertTo-SecureString)
        $tokenSaved = $true
        Write-Host '저장해 둔 Cloudflare 토큰을 씀 (바꾸려면 -NewToken)'
    } catch { Remove-Item $tokenFile -Force -ErrorAction SilentlyContinue }
}
if (-not $env:CLOUDFLARE_API_TOKEN) {
    $sec = Read-Host 'Cloudflare API 토큰을 붙여 넣고 Enter (화면에는 안 보여요, 다음부터는 묻지 않음)' -AsSecureString
    $env:CLOUDFLARE_API_TOKEN = PlainOf $sec
}
# 붙여 넣을 때 딸려 온 공백·줄바꿈은 뺌 (한 글자라도 더 붙으면 Cloudflare 가 거절함)
$env:CLOUDFLARE_API_TOKEN = $env:CLOUDFLARE_API_TOKEN.Trim()
if (-not $env:CLOUDFLARE_API_TOKEN) { Write-Host '토큰이 비어 있어요. 아무것도 올리지 않았어요.' -ForegroundColor Red; exit 1 }

$lines = Get-Content $props -Encoding UTF8
function Prop([string]$name) {
    $l = $lines | Where-Object { $_ -match ('^\s*' + $name + '\s*=') } | Select-Object -First 1
    if ($l) { return ($l -split '=', 2)[1].Trim() } else { return '' }
}
$dataKey = Prop 'TAGO_SERVICE_KEY'
if (-not $dataKey) { throw 'local.properties 에 TAGO_SERVICE_KEY 가 없어요' }

Write-Host '준비: 지난 운행 기록 데이터베이스(D1, 이름 tagohub-log) 확인 중...'
$d1Err = Join-Path $env:TEMP 'tagohub-d1.err'
# 데이터베이스 목록 (못 받으면 $null, 하나도 없으면 빈 목록). 화면 안내 줄이 섞여도 끝의 JSON 만 읽음
function D1List {
    $raw = (& npx --yes wrangler@4.163.0 d1 list --json 2>$d1Err | Out-String)
    $m = [regex]::Match($raw, '(?s)(?:^|\n)\s*(\[.*\])\s*$')
    if (-not $m.Success) { $script:d1Why = $raw + (Get-Content $d1Err -Raw -ErrorAction SilentlyContinue); return $null }
    try { $parsed = ConvertFrom-Json $m.Groups[1].Value } catch { $script:d1Why = $raw; return $null }
    return ,@($parsed | ForEach-Object { $_ })
}
function FindLog($list) { return $list | Where-Object { $_.name -eq 'tagohub-log' } | Select-Object -First 1 }
$d1Why = ''
$dbs = D1List
# npx 가 wrangler 를 받다가 한 번 실패하는 일이 있어 (npm ENOENT, 2026-12-23) 한 번 더. 토큰이 거절된 것이면 되풀이하지 않음
if ($null -eq $dbs -and $d1Why -notmatch '9106|9109|10000|10502|10429') { Start-Sleep -Seconds 3; $dbs = D1List }
$db = $null
if ($null -ne $dbs) {
    $db = FindLog $dbs
    if (-not $db) {
        Write-Host '  처음이라 새로 만드는 중...'
        $made = (& npx --yes wrangler@4.163.0 d1 create tagohub-log 2>&1 | Out-String)
        $again = D1List
        if ($null -ne $again) { $db = FindLog $again }
        if (-not $db) { $d1Why = $made }
    }
}
if ($db -and $db.uuid) {
    Write-Host '  데이터베이스 있음'
} else {
    Write-Host '  데이터베이스를 확인하지 못해 배포를 멈췄어요. 이유:'
    # wrangler 메시지에서 오류 줄만 (키·토큰은 들어 있지 않음)
    ($d1Why -split "`n" | Where-Object { $_ -match 'ERROR|error|Authentication|permission|code:|10000|7403' } | Select-Object -First 6) | ForEach-Object { Write-Host "    $_" }
    Write-Host '  "Authentication error" 나 권한 이야기가 나오면: API 토큰에 Account - D1 - Edit 권한을 더한 뒤 다시 실행'
    # 토큰 자체가 틀리면(9106) 뒤 단계도 모두 실패하므로 여기서 멈춤
    if ($d1Why -match '9106|Authentication failed \(status: 400\)') {
        # 저장해 둔 토큰이 거절되면(지웠거나 바꿈) 버려서 다음 실행 때 새로 묻게
        Remove-Item $tokenFile -Force -ErrorAction SilentlyContinue
        Write-Host '  API 토큰이 맞지 않아요 (Cloudflare 가 거절). 저장해 둔 토큰은 지웠어요. 다시 실행해서 새 토큰을 붙여 넣어 주세요. 아무것도 올리지 않았어요.' -ForegroundColor Red
        exit 1
    }
    # 데이터베이스 없이 올리면 로그인·중계 주소·상태 확인이 모두 끊김 (2026-12-23 에 그렇게 올라가 /w/health 가 503)
    Write-Host '  아무것도 올리지 않았어요. 사이트는 그대로예요. 잠시 뒤 다시 실행해 주세요.' -ForegroundColor Red
    exit 1
}
# 처음 붙여 넣은 토큰이 Cloudflare 에서 통하면 저장 (이 Windows 계정으로만 풀림)
if (-not $tokenSaved -and $null -ne $dbs) {
    ($env:CLOUDFLARE_API_TOKEN | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString) | Set-Content $tokenFile -Encoding ASCII
    Write-Host '  Cloudflare 토큰을 저장했어요. 다음부터는 붙여 넣지 않아도 돼요.'
}

Write-Host '준비: 정류장·노선 자료 조각 만드는 중 (웹·PC 버전용, 최신 DB 를 받아서)...'
# 파이썬 찾기 (윈도우 스토어 가짜 python 은 건너뜀)
$py = $null
foreach ($p in @("$env:LOCALAPPDATA\Python\pythoncore-*\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "C:\Program Files\Python3*\python.exe")) {
    $found = Get-ChildItem $p -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
    if ($found) { $py = $found.FullName; break }
}
if (-not $py) {
    $cmd = Get-Command python -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -notmatch 'WindowsApps' } | Select-Object -First 1
    if ($cmd) { $py = $cmd.Source }
}
if ($py) {
    $env:PYTHONIOENCODING = 'utf-8'
    & $py (Join-Path $PSScriptRoot '..\..\pipeline\build_web_data.py') --out (Join-Path $PSScriptRoot 'public\data')
    # 최신 정류장 DB 를 못 받으면 멈춤 (예전엔 앱 안 10월 DB 로 만들어 올려서 웹 자료가 예전으로 돌아갔음, 2026-11-25)
    if ($LASTEXITCODE -ne 0) {
        Write-Host '  최신 정류장 DB 를 받지 못해 배포를 멈췄어요. 아무것도 올리지 않았어요. 잠시 뒤 다시 실행해 주세요.' -ForegroundColor Red
        exit 1
    }
    # 클라우드 서버 접속을 막는 지역(천안·구미)의 공식 배차시간표는 이 컴퓨터에서 받아 같이 올림 (실패해도 계속)
    # 7일에 한 번만 새로 받고 그 사이에는 pipeline/cache/times 에 보관한 것을 씀
    Write-Host '준비: 천안·구미 버스 배차시간표 (7일마다 새로 받음, 받을 때는 2~3분)...'
    & $py (Join-Path $PSScriptRoot '..\..\pipeline\fetch_city_times.py') --out (Join-Path $PSScriptRoot 'public\data')
} else {
    Write-Host '  파이썬이 없어서 자료 조각은 건너뜀 (웹·PC 버전의 정류장 찾기만 빠짐)'
}

# public 에는 자료 조각(data)과 _headers 만 둠 (아래 3/3 에서 화면과 합쳐 올림)
$pub = Join-Path $PSScriptRoot 'public'
Get-ChildItem $pub -File | Where-Object { $_.Name -ne '_headers' } | Remove-Item -Force
Get-ChildItem $pub -Directory | Where-Object { $_.Name -ne 'data' } | Remove-Item -Recurse -Force
# 브이월드(국토교통부) 지도 키 (local.properties 의 VWORLD_KEY). 웹 지도 그림을 브라우저가 바로 받으려고 웹 페이지에도 넣음
# (공개되는 종류, 브이월드에 등록한 서비스 주소용). 키가 없으면 빈 값 → 웹 지도는 OpenStreetMap
$vwKey = (Prop 'VWORLD_KEY') -replace '[^A-Za-z0-9-]', ''
# 카카오 지도 JavaScript 키 (KAKAO_JS_KEY, 웹 페이지에 들어가도 되는 키): 관리자가 "지도 고치기" 중일 때만 쓰는 카카오 지도 (site/js/map.js kakaoImpl)
$jsKey = (Prop 'KAKAO_JS_KEY') -replace '[^A-Za-z0-9]', ''

# 타볼까 (Cloudflare Pages): 화면·자료·서버 코드 모두 (pages/functions 가 같은 src/index.js 를 돌림)
# API 토큰에 "Cloudflare Pages: Edit" 권한이 있어야 함
$pagesProject = 'tabolkka'
$pagesUrl = "https://$pagesProject.pages.dev"
$pagesRoot = Join-Path $PSScriptRoot 'pages'
Push-Location $pagesRoot
$null = (& npx --yes wrangler@4.163.0 pages project create $pagesProject --production-branch main 2>&1 | Out-String)
Pop-Location
# 비밀 값은 모아 뒀다가 아래에서 한 번에 올림 (값은 화면에 쓰지 않음).
# 예전엔 하나씩 15번 따로 올려서 이 단계만 25분쯤 걸렸음 (2026-12-01)
$secrets = [ordered]@{}
function PutSecret([string]$name, [string]$value) {
    if ($value) { $script:secrets[$name] = $value }
}

Write-Host '1/3 비밀 값 모으는 중...'
$appToken = Prop 'TAGO_PROXY_TOKEN'
if (-not $appToken) { $appToken = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') }
PutSecret 'APP_TOKEN' $appToken
PutSecret 'DATA_GO_KR_KEY' $dataKey
# 앱이 자리표시(TAGOHUB_<이름>)로 보내는 키들 (src/proxy.js 의 KEY_NAMES). 비어 있는 것은 건너뜀
$fallback = @{ 'KLID_BUS_KEY' = 'TAGO_SERVICE_KEY'; 'KAC_API_KEY' = 'TAGO_SERVICE_KEY' }
foreach ($name in @('TAGO_SERVICE_KEY', 'KLID_BUS_KEY', 'KAC_API_KEY', 'KRIC_SUBWAY_KEY', 'SEOUL_SIGNAL_KEY', 'EX_API_KEY', 'SEOUL_SUBWAY_KEY', 'KMA_HUB_KEY', 'KEPCO_API_KEY', 'VWORLD_KEY', 'OPINET_KEY', 'DEV_IDS', 'ITS_API_KEY', 'HRFCO_API_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'UTIC_API_KEY', 'SGIS_KEY', 'SGIS_SECRET')) {
    $v = Prop $name
    if (-not $v -and $fallback.ContainsKey($name)) { $v = Prop $fallback[$name] }
    if ($v) {
        PutSecret $name $v
        Write-Host "  $name 준비"
    } else {
        Write-Host "  $name 없음 (건너뜀)"
    }
}

# 지도 고치기 관리자 키 (노선 모양·정류장·역 위치를 고칠 수 있는 사람만 아는 값). local.properties 의 EDIT_ADMIN_KEY,
# 없으면 새로 만들어 local.properties 에 적음 (화면에는 안 보임 → 앱·웹 설정의 "관리자 키"에 local.properties 의 값을 붙여 넣음)
$adminKey = Prop 'EDIT_ADMIN_KEY'
if (-not $adminKey) {
    $adminKey = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    # 마지막 줄 끝에 줄바꿈이 없어도 붙지 않게 줄 목록으로 다시 씀
    @(Get-Content $props -Encoding UTF8) + "EDIT_ADMIN_KEY=$adminKey" | Set-Content $props -Encoding UTF8
    Write-Host '  지도 고치기 관리자 키를 새로 만들어 local.properties 의 EDIT_ADMIN_KEY 에 적었어요'
}
PutSecret 'EDIT_ADMIN_KEY' $adminKey
Write-Host '  지도 고치기 관리자 키 넣음'

# 예약 작업 열쇠: GitHub Actions(.github/workflows/server-cron.yml)가 1분마다 타볼까 /w/cron 을 부를 때 씀.
# 없으면 새로 만들어 local.properties 의 CRON_KEY 에 적음 → 같은 값을 GitHub 저장소 Settings → Secrets → Actions 의 CRON_KEY 에 넣어야 함
$cronKey = Prop 'CRON_KEY'
if (-not $cronKey) {
    $cronKey = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    @(Get-Content $props -Encoding UTF8) + "CRON_KEY=$cronKey" | Set-Content $props -Encoding UTF8
    Write-Host '  예약 작업 열쇠를 새로 만들어 local.properties 의 CRON_KEY 에 적었어요 (GitHub 비밀값 CRON_KEY 에도 같은 값을 넣어 주세요)'
}
PutSecret 'CRON_KEY' $cronKey
Write-Host '  예약 작업 열쇠 넣음'

# 국내 중계 열쇠: 이 PC 의 server/relay/relay.mjs 가 타볼까에 터널 주소를 알리고, 타볼까가 중계에 물을 때 씀 (src/krrelay.js).
# 없으면 새로 만들어 local.properties 의 RELAY_KEY 에 적음 (중계는 같은 파일에서 읽음)
$relayKey = Prop 'RELAY_KEY'
if (-not $relayKey) {
    $relayKey = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    @(Get-Content $props -Encoding UTF8) + "RELAY_KEY=$relayKey" | Set-Content $props -Encoding UTF8
    Write-Host '  국내 중계 열쇠를 새로 만들어 local.properties 의 RELAY_KEY 에 적었어요'
}
PutSecret 'RELAY_KEY' $relayKey
Write-Host '  국내 중계 열쇠 넣음'

# 웹 버전 앱 제보 → 폰 앱과 같은 Firebase(Firestore reports). app/google-services.json 에서 (값은 화면에 쓰지 않음)
$gs = Join-Path $PSScriptRoot '..\..\app\google-services.json'
if (Test-Path $gs) {
    $g = Get-Content $gs -Raw -Encoding UTF8 | ConvertFrom-Json
    $client = @($g.client) | Select-Object -First 1
    $fbKey = (@($client.api_key) | Select-Object -First 1).current_key
    $fbCert = (@($client.oauth_client) | Where-Object { $_.android_info } | Select-Object -First 1).android_info.certificate_hash
    if ($fbKey) {
        PutSecret 'FIREBASE_API_KEY' $fbKey
        PutSecret 'FIREBASE_PROJECT_ID' $g.project_info.project_id
        if ($fbCert) { PutSecret 'FIREBASE_ANDROID_CERT' $fbCert }
        Write-Host '  Firebase 제보 설정 넣음'
    }
} else {
    Write-Host '  app/google-services.json 없음 → 웹 제보는 깃허브로'
}

# 모은 비밀 값을 한 번에 (wrangler pages secret bulk). 지난번에 올린 것과 같으면 건너뜀 (값 대신 지문만 저장)
$secretJson = $secrets | ConvertTo-Json -Compress
$sha = [Security.Cryptography.SHA256]::Create()
$secretHash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($secretJson))) -replace '-', ''
$hashFile = Join-Path $stateDir 'secrets.sha256'
$lastHash = if (Test-Path $hashFile) { (Get-Content $hashFile -Raw).Trim() } else { '' }
if ($SkipSecrets) {
    Write-Host '  비밀 값: 지난 배포 때 넣은 그대로 둠 (-SkipSecrets)'
} elseif (-not $ForceSecrets -and $secretHash -eq $lastHash) {
    Write-Host "  비밀 값 $($secrets.Count)개: 지난번과 같아서 건너뜀 (다시 올리려면 -ForceSecrets)"
} else {
    Write-Host "  비밀 값 $($secrets.Count)개 한 번에 올리는 중..."
    $tmp = Join-Path $stateDir ('secrets-' + [guid]::NewGuid().ToString('N') + '.json')
    try {
        [IO.File]::WriteAllText($tmp, $secretJson, (New-Object Text.UTF8Encoding $false))
        Push-Location $pagesRoot
        $sout = (& npx --yes wrangler@4.163.0 pages secret bulk $tmp --project-name $pagesProject 2>&1 | Out-String)
        $sok = $LASTEXITCODE -eq 0
        Pop-Location
    } finally {
        Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    }
    if ($sok) {
        Set-Content $hashFile $secretHash -Encoding ASCII
        Write-Host '  비밀 값 올림'
    } else {
        Remove-Item $hashFile -Force -ErrorAction SilentlyContinue
        Write-Host '  비밀 값을 올리지 못했어요 (다음 실행 때 다시 올림). 이유:' -ForegroundColor Yellow
        # wrangler 메시지에서 오류 줄만 (값은 들어 있지 않음)
        ($sout -split "`n" | Where-Object { $_ -match 'ERROR|error|Authentication|permission|code:' } | Select-Object -First 6) | ForEach-Object { Write-Host "    $_" }
    }
}

Write-Host '2/3 local.properties 에 서버 주소(타볼까) 적는 중...'
$keep = Get-Content $props -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*TAGO_PROXY_(URL|TOKEN)\s*=' }
# 앱은 타볼까 주소를 씀
$keep + "TAGO_PROXY_URL=$pagesUrl" + "TAGO_PROXY_TOKEN=$appToken" | Set-Content $props -Encoding UTF8

Write-Host "3/3 타볼까 올리는 중 ($pagesUrl)..."
# dist = 화면(site) + 자료 조각(public/data) + 브이월드 지도 키(config.js) + _headers + _routes.json(서버 길만 서버 코드로)
$dist = Join-Path $pagesRoot 'dist'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory $dist | Out-Null
Get-ChildItem (Join-Path $PSScriptRoot 'site') | Copy-Item -Destination $dist -Recurse -Force
if (Test-Path (Join-Path $pub 'data')) { Copy-Item (Join-Path $pub 'data') -Destination $dist -Recurse -Force }
# 걷기·자전거 길찾기 도로망 조각 (공공 도로중심선, pipeline/build_walk_tiles.py 로 만들어 pipeline/cache/walk/walk 에 둠).
# 도로중심선이 바뀔 때만 다시 만들면 되고, 올릴 때는 바뀐 파일만 올라감 (약 4,600개). 없으면 걷기·자전거 길찾기가 안 됨
# 인도·자전거도로·육교까지 넣은 것(pipeline/build_walk_paths.mjs → walk_paths)이 있으면 그것을 올림
$walk = Join-Path $PSScriptRoot '..\..\pipeline\cache\walk\walk_paths'
if (-not (Test-Path $walk)) { $walk = Join-Path $PSScriptRoot '..\..\pipeline\cache\walk\walk' }
if (Test-Path $walk) {
    New-Item -ItemType Directory (Join-Path $dist 'data\walk') -Force | Out-Null
    Copy-Item (Join-Path $walk '*.bin') -Destination (Join-Path $dist 'data\walk') -Force
    Write-Host "  걷기 도로망 조각 $(@(Get-ChildItem $walk -File).Count)개 같이 올림"
}
# 자동차 길찾기 도로망 조각 (국토교통부 표준노드링크, pipeline/build_car_tiles.py → pipeline/cache/car/<층>, 약 4,700개).
# 없으면 자동차 길찾기가 안 됨
$car = Join-Path $PSScriptRoot '..\..\pipeline\cache\car'
if (Test-Path (Join-Path $car '2')) {
    New-Item -ItemType Directory (Join-Path $dist 'data') -Force | Out-Null
    Copy-Item $car -Destination (Join-Path $dist 'data') -Recurse -Force
    # 곧 여는 길을 뺀 칸 (pipeline/build_soon_tiles.py, src/soon.js 가 여는 때까지 대신 줌)
    $carBefore = Join-Path $PSScriptRoot '..\..\pipeline\cache\car_before'
    if (Test-Path $carBefore) { Copy-Item $carBefore -Destination (Join-Path $dist 'data') -Recurse -Force }
    Write-Host "  자동차 도로망 조각 $(@(Get-ChildItem $car -File -Recurse).Count)개 같이 올림"
}
# 대중교통 길찾기 노선망 조각 (국가교통DB 전국 GTFS, pipeline/build_transit.py parse·write → pipeline/cache/transit/tiles, 72개).
# 없으면 대중교통 길찾기가 안 됨
$transit = Join-Path $PSScriptRoot '..\..\pipeline\cache\transit\tiles'
# 방금 만든 지금 노선표로 없어진 노선을 빼고 새 노선을 넣어 다시 씀 (2026-12-22: 2025-03 GTFS 라 없어진 전주 541번을 안내했음).
# GTFS 묶음이 이 PC 에 있을 때만, 실패하면 지난번 조각 그대로
$routesNow = Join-Path $PSScriptRoot 'public\data\routes'
if ($py -and (Test-Path (Join-Path $transit '..\patterns.pkl.gz')) -and (Test-Path (Join-Path $routesNow '1023.json'))) {
    $buildTransit = Join-Path $PSScriptRoot '..\..\pipeline\build_transit.py'
    & $py $buildTransit live $routesNow
    if ($LASTEXITCODE -eq 0) { & $py $buildTransit write }
    if ($LASTEXITCODE -ne 0) { Write-Host '  길찾기 노선망을 지금 노선표로 고치지 못해 지난번 것을 올려요.' -ForegroundColor Yellow }
}
if (Test-Path (Join-Path $transit 'index.json')) {
    $to = Join-Path $dist 'data\transit'
    New-Item -ItemType Directory $to -Force | Out-Null
    Copy-Item (Join-Path $transit '*.json') -Destination $to -Force
    Write-Host "  대중교통 노선망 조각 $(@(Get-ChildItem $to -File).Count)개 같이 올림"
}
# 고속도로 소통 링크 모양 (국가교통정보센터 소통을 칠할 고속국도·도시고속 링크, pipeline/build_ex_links.py → pipeline/cache/ex_links.json)
$exLinks = Join-Path $PSScriptRoot '..\..\pipeline\cache\ex_links.json'
if (Test-Path $exLinks) {
    New-Item -ItemType Directory (Join-Path $dist 'data\files') -Force | Out-Null
    Copy-Item $exLinks -Destination (Join-Path $dist 'data\files\ex_links.json') -Force
    Write-Host "  고속도로 소통 링크 모양 같이 올림"
}
# 국도·지방도 소통 링크 모양 (0.5도 칸마다, pipeline/build_road_links.py → pipeline/cache/road_links). ids.tsv 는 국내 중계가 받아 링크를 고름
$roadLinks = Join-Path $PSScriptRoot '..\..\pipeline\cache\road_links'
if (Test-Path (Join-Path $roadLinks 'index.json')) {
    $to = Join-Path $dist 'data\files\road_links'
    New-Item -ItemType Directory $to -Force | Out-Null
    Copy-Item (Join-Path $roadLinks '*') -Destination $to -Force
    Write-Host "  국도·지방도 소통 링크 모양 $(@(Get-ChildItem $to -File).Count)개 같이 올림"
}
# 시내 도로(시군도) 소통 링크 모양 (0.1도 칸, build_road_links.py --city-out → pipeline/cache/road_links_city). Pages 는 파일 2만 개까지라 넘지 않게 볼 것
$cityLinks = Join-Path $PSScriptRoot '..\..\pipeline\cache\road_links_city'
if (Test-Path (Join-Path $cityLinks 'index.json')) {
    $to = Join-Path $dist 'data\files\road_links_city'
    New-Item -ItemType Directory $to -Force | Out-Null
    Copy-Item (Join-Path $cityLinks '*') -Destination $to -Force
    Write-Host "  시내 도로 소통 링크 모양 $(@(Get-ChildItem $to -File).Count)개 같이 올림"
}
Copy-Item (Join-Path $pub '_headers') -Destination $dist -Force
# 표 자료(.tsv·.csv)는 text/plain 으로: Cloudflare 는 tsv·csv 를 압축하지 않아 원래 크기 그대로 나갔음
# (지하철 열차 metro_trains.tsv 1.7MB → 압축 0.5MB, 기차 시간표 0.34MB → 0.07MB, 2026-12-08). 파일마다 한 줄씩 (Pages 규칙 100개 한도 안)
$tables = @(Get-ChildItem (Join-Path $dist 'data\files') -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.tsv', '.csv' } | Sort-Object Name)
if ($tables.Count -gt 0 -and $tables.Count -le 80) {
    $rules = $tables | ForEach-Object { "/data/files/$($_.Name)`n  Content-Type: text/plain; charset=utf-8" }
    [IO.File]::AppendAllText((Join-Path $dist '_headers'), "`n# 표 자료를 압축해 보내게 (deploy.ps1 이 붙임)`n" + ($rules -join "`n") + "`n", (New-Object Text.UTF8Encoding $false))
}
# 화면 코드 미리 받기: js 파일이 서로 불러 4단계로 차례차례 받던 것을 처음에 한꺼번에 (나중에 받는 파일은 아래 hash_assets.py 가 뺌)
$indexPath = Join-Path $dist 'index.html'
$preload = (Get-ChildItem (Join-Path $dist 'js') -Filter '*.js' -File | Where-Object { $_.Name -ne 'app.js' } | Sort-Object Name | ForEach-Object { "  <link rel=`"modulepreload`" href=`"js/$($_.Name)`">" }) -join "`n"
$indexHtml = [IO.File]::ReadAllText($indexPath)
$appTag = '  <script type="module" src="js/app.js"></script>'
if ($indexHtml.Contains($appTag)) { [IO.File]::WriteAllText($indexPath, $indexHtml.Replace($appTag, $preload + "`n" + $appTag), (New-Object Text.UTF8Encoding $false)) }
# 화면 파일 이름에 내용 해시를 붙여 dist/a/ 에 (tools/hash_assets.py): 브라우저·서비스 워커(site/sw.js)가 오래 저장해 두고 바로 씀.
# 못 하면 배포를 멈춤 (index.html 이 없는 파일을 가리키면 화면이 안 열리므로)
if ($py) {
    & $py (Join-Path $PSScriptRoot 'tools\hash_assets.py') $dist
    if ($LASTEXITCODE -ne 0) { Write-Host '  화면 파일 이름 바꾸기에 실패해 배포를 멈췄어요. 아무것도 올리지 않았어요.' -ForegroundColor Red; exit 1 }
} else { Write-Host '  파이썬이 없어 화면 파일을 해시 이름으로 바꾸지 못했어요 (예전처럼 js/ 를 늘 새로 확인)' -ForegroundColor Yellow }
Copy-Item (Join-Path $pagesRoot '_routes.json') -Destination $dist -Force
[IO.File]::WriteAllText((Join-Path $dist 'config.js'), "window.TAGOHUB_VWORLD_KEY = `"$vwKey`";`nwindow.TAGOHUB_KAKAO_JS_KEY = `"$jsKey`";`n", (New-Object Text.UTF8Encoding $false))
# Pages 설정 (데이터베이스 번호가 들어가 저장소에는 안 올림: .gitignore)
$ptoml = "name = `"$pagesProject`"`npages_build_output_dir = `"./dist`"`ncompatibility_date = `"2025-10-01`"`n"
# OSRM 공개 시험 서버(router.project-osrm.org)에 노선 모양을 묻지 않음: 이용 정책상 서비스용이 아님 (src/shape.js noOsrm, 2026-12-09)
$ptoml += "`n[vars]`nOSRM_OFF = `"1`"`n"
# AI 장소 검색 (src/aisearch.js): Cloudflare Workers AI, 열쇠 없음, 하루 무료량 안에서만
$ptoml += "`n[ai]`nbinding = `"AI`"`n"
if ($db -and $db.uuid) { $ptoml += "`n[[d1_databases]]`nbinding = `"DB`"`ndatabase_name = `"tagohub-log`"`ndatabase_id = `"$($db.uuid)`"`n" }
[IO.File]::WriteAllText((Join-Path $pagesRoot 'wrangler.toml'), $ptoml, (New-Object Text.UTF8Encoding $false))
# 올리기: "Deployment complete" 가 안 나오면(Cloudflare 연결이 끊기는 등) 30초 쉬고 두 번 더. 예전엔 실패해도 끝에 "상태: ok" 라고 나왔음
# (2026-12-02 "Received a malformed response from the API" — 사이트는 예전 판 그대로인데 성공처럼 보였음)
$deployed = $false
for ($try = 1; $try -le 3 -and -not $deployed; $try++) {
    if ($try -gt 1) { Write-Host "  올리기 실패 → 30초 뒤 다시 ($try/3)" -ForegroundColor Yellow; Start-Sleep -Seconds 30 }
    Push-Location $pagesRoot
    $pout = (& npx --yes wrangler@4.163.0 pages deploy dist --project-name $pagesProject --branch main --commit-dirty=true 2>&1 | Out-String)
    Pop-Location
    Write-Host $pout
    $deployed = $pout -match 'Deployment complete'
    if ($pout -match 'Authentication error|10000') { break }
}
if ($pout -match 'Authentication error|10000') { Write-Host '  Pages 권한이 없어요: Cloudflare API 토큰에 "Cloudflare Pages: Edit" 권한을 더한 뒤 다시 실행해 주세요' }
if (-not $vwKey) { Write-Host "  브이월드 키(VWORLD_KEY)가 없어 웹 지도는 OpenStreetMap 으로 나와요" }

if (-not $deployed) {
    Write-Host "올리지 못했어요. 사이트는 예전 판 그대로예요. 잠시 뒤 다시 실행해 주세요." -ForegroundColor Red
    exit 1
}
Start-Sleep -Seconds 3
try { $h = (Invoke-WebRequest "$pagesUrl/health" -UseBasicParsing).Content } catch { $h = $_.Exception.Message }
Write-Host "끝: $pagesUrl (상태: $h)"
} finally {
    Pop-Location
}
