# 启动本机宿主（Local Host）：首次会弹 Windows 原生目录选择器，授权目录即沙箱可写根。
#
# 用法：
#   .\scripts\start-local-host.ps1                     # 首次：选目录 → 起宿主（127.0.0.1:19090）
#   .\scripts\start-local-host.ps1 -Grant 'D:\资料'     # 静默授权某个目录后启动
#   .\scripts\start-local-host.ps1 -ListGrants          # 只看已授权目录
#   .\scripts\start-local-host.ps1 -Port 19100 -SandboxMode workspace-write
#
# 密钥只从仓库根 .env 读取，脚本内不保存任何口令。
param(
  [string[]]$Grant = @(),
  [switch]$ListGrants,
  [string[]]$Revoke = @(),
  [int]$Port = 19090,
  [string]$User = 'local-host',
  [string]$SandboxMode = 'workspace-write'
)
$ErrorActionPreference = 'Stop'

$appRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $appRoot)
Set-Location $appRoot

$dot = @{}
foreach ($line in Get-Content (Join-Path $repoRoot '.env')) {
  $t = $line.Trim(); if (-not $t -or $t.StartsWith('#')) { continue }
  $i = $t.IndexOf('='); if ($i -le 0) { continue }
  $dot[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
}
if (-not $env:BLUEJAY_DSH_HOME -and $dot['BLUEJAY_DSH_HOME']) { $env:BLUEJAY_DSH_HOME = $dot['BLUEJAY_DSH_HOME'] }

if ($ListGrants) { node bin/local-host.mjs --grants; exit 0 }

$nodeArgs = @('bin/local-host.mjs', '--port', $Port, '--user', $User, '--no-open')
foreach ($g in $Grant) { $nodeArgs += @('--grant', $g) }
foreach ($r in $Revoke) { $nodeArgs += @('--revoke', $r) }

# 模型网关密钥：变量名由 src/config.mjs 的 apiKeyEnv 决定，按名字从 .env 取（不打印）
$m = Select-String -Path (Join-Path $appRoot 'src/config.mjs') -Pattern "apiKeyEnv:s*'([^']+)'" | Select-Object -First 1
if ($m) {
  $keyName = $m.Matches[0].Groups[1].Value
  if (-not [Environment]::GetEnvironmentVariable($keyName) -and $dot['LLM_API_KEY']) {
    [Environment]::SetEnvironmentVariable($keyName, $dot['LLM_API_KEY'], 'Process')
  }
  if (-not [Environment]::GetEnvironmentVariable($keyName)) {
    Write-Warning "未找到模型网关密钥 $keyName（.env 也没有）；宿主能起，但对话会失败。"
  }
}
if (-not $env:BLUEJAY_LLM_MODEL) { $env:BLUEJAY_LLM_MODEL = 'hub-qiniu/deepseek-v4.1-flash-1017' }
$env:BLUEJAY_SANDBOX_MODE = $SandboxMode

Write-Host ("启动本机宿主：端口 {0}，沙箱模式 {1}" -f $Port, $SandboxMode)
node @nodeArgs
