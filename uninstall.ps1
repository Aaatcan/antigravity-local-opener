[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$port = if ($env:AGY_OPENER_PORT) { [int]$env:AGY_OPENER_PORT } else { 18765 }
$taskName = 'AntigravityLocalOpener'

$cur = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2 -ErrorAction SilentlyContinue
if ($cur -and $cur.pid) {
    Stop-Process -Id $cur.pid -Force -ErrorAction SilentlyContinue
    Write-Output "已停止后台服务 (PID=$($cur.pid))"
} else {
    Write-Output '后台服务当前未运行'
}

if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output "已移除计划任务: $taskName"
} else {
    Write-Output "未找到计划任务: $taskName"
}
Write-Output '卸载完成（本地脚本目录未被删除，如需彻底清除请手动删除本目录）。'