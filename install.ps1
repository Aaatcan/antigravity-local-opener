[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverJs = Join-Path $scriptDir 'server.mjs'
$ensurePs = Join-Path $scriptDir 'ensure-running.ps1'
$focusCs = Join-Path $scriptDir 'focus-explorer.cs'
$focusExe = Join-Path $scriptDir 'focus-explorer.exe'
$conhostExe = Join-Path $env:SystemRoot 'System32\conhost.exe'
$taskName = 'AntigravityLocalOpener'

# 1. Locate Node.js
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) {
    $nodeCmd.Source
} elseif (Test-Path 'C:\Program Files\nodejs\node.exe') {
    'C:\Program Files\nodejs\node.exe'
} else {
    throw '未找到 node.exe，请先安装 Node.js (v18+)。'
}
Write-Output "[1/4] Node.js: $nodeExe"

# 2. Compile focus-explorer.exe from source using built-in .NET Framework 4 csc.exe
$cscCandidates = @(
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)
$cscExe = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cscExe) {
    Write-Warning '[2/4] 未找到系统 csc.exe，跳过窗口置顶工具编译（仍可正常弹窗，但可能需要点任务栏）。'
} else {
    & $cscExe /nologo /optimize+ /target:exe /reference:Microsoft.CSharp.dll "/out:$focusExe" $focusCs
    if ($LASTEXITCODE -ne 0) { throw '编译 focus-explorer.cs 失败。' }
    Write-Output "[2/4] 编译完成: $focusExe"
}

# 3. Register user-level Windows Scheduled Task (conhost --headless, no admin needed)
$action = New-ScheduledTaskAction -Execute $conhostExe -Argument "--headless `"$nodeExe`" `"$serverJs`""
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
try {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Write-Output "[3/4] 计划任务已注册（登录自启 + 按需拉起）: $taskName"
} catch {
    Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings -Force | Out-Null
    Write-Output "[3/4] 计划任务已注册（按需拉起模式）: $taskName"
}

# 4. Restart cleanly if already running, then verify health
$port = if ($env:AGY_OPENER_PORT) { [int]$env:AGY_OPENER_PORT } else { 18765 }
$old = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2 -ErrorAction SilentlyContinue
if ($old -and $old.pid) {
    Stop-Process -Id $old.pid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 400
}

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ensurePs
if ($LASTEXITCODE -ne 0) { throw '服务启动校验失败。' }

Write-Output "`n[4/4] 安装完成！可将以下规则片段写入 ~/.gemini/GEMINI.md："
Write-Output @"
- 最终交付本地成品文件或目录时，运行：
  powershell -NoProfile -ExecutionPolicy Bypass -File "$ensurePs" -Reveal -Target "<绝对路径>"
  （后台直弹资源管理器并置顶，不经过浏览器；需要默认软件打开时改用 -Open）
"@