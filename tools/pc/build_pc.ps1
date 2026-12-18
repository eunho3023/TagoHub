# 타볼까 PC판 만들기 (tools/pc/Tabolkka.cs). 결과: TagoHub-pc\타볼까.exe + web\ (인터넷 없이 열림)
# 먼저 server\tago-proxy\deploy.ps1 로 웹을 배포해 server\tago-proxy\pages\dist 가 최신이어야 함.
# Windows 기본 .NET Framework 4 컴파일러만 씀 (따로 설치할 것 없음).
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dist = Join-Path $root 'server\tago-proxy\pages\dist'
$out = Join-Path $root 'TagoHub-pc'
if (-not (Test-Path (Join-Path $dist 'index.html'))) { throw "웹 결과물이 없어요: $dist (deploy.ps1 을 먼저 돌리세요)" }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }

New-Item -ItemType Directory $out -Force | Out-Null
$ico = Join-Path $PSScriptRoot 'tabolkka.ico'
$tmp = Join-Path $out 'Tabolkka.exe'
$exe = Join-Path $out '타볼까.exe'
$args = @('/nologo', '/target:winexe', '/optimize+', "/out:$tmp", '/codepage:65001', '/r:System.Management.dll', '/r:System.Windows.Forms.dll')
if (Test-Path $ico) { $args += "/win32icon:$ico" }
& $csc @args (Join-Path $PSScriptRoot 'Tabolkka.cs')
if ($LASTEXITCODE -ne 0) { throw 'exe 빌드 실패' }
Move-Item $tmp $exe -Force

# 화면·자료 복사 (서버 설정 파일은 빼고). 바뀐 파일만 (robocopy /MIR)
$web = Join-Path $out 'web'
robocopy $dist $web /MIR /XF _headers _routes.json /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "web 복사 실패 ($LASTEXITCODE)" }
$size = (Get-ChildItem $web -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
"끝: $exe  (web $([math]::Round($size)) MB)"

exit 0
