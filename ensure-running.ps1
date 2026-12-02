param(
    [string]$Target = '',
    [switch]$Reveal,
    [switch]$Open,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraTargets = @()
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$port = if ($env:AGY_OPENER_PORT) { [int]$env:AGY_OPENER_PORT } else { 18765 }
$healthUrl = "http://127.0.0.1:$port/health"
$taskName = 'AntigravityLocalOpener'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$tokenFile = Join-Path $scriptDir 'token.txt'
$serverJs = Join-Path $scriptDir 'server.mjs'
$conhostExe = Join-Path $env:SystemRoot 'System32\conhost.exe'

$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } elseif (Test-Path 'C:\Program Files\nodejs\node.exe') { 'C:\Program Files\nodejs\node.exe' } else { '' }

$blockedOpenExts = @(
    '.exe','.bat','.cmd','.com','.msi','.msp','.msu','.scr','.pif',
    '.ps1','.psm1','.psd1','.vbs','.vbe','.js','.jse','.mjs','.cjs',
    '.wsf','.wsh','.hta','.cpl','.reg','.inf','.lnk','.jar','.py',
    '.pyw','.sh','.dll','.sys','.ocx'
)

function Test-OpenerHealth {
    try {
        $r = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -ErrorAction Stop
        return ($r.ok -eq $true)
    } catch {
        return $false
    }
}

$started = $false
if (Test-OpenerHealth) {
    $started = $true
} else {
    $null = & schtasks.exe /run /tn $taskName 2>&1
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Milliseconds 200
        if (Test-OpenerHealth) {
            $started = $true
            break
        }
    }
    if (-not $started -and (Test-Path $conhostExe) -and $nodeExe -and (Test-Path $nodeExe)) {
        Start-Process -FilePath $conhostExe -ArgumentList "--headless `"$nodeExe`" `"$serverJs`"" -WindowStyle Hidden
        for ($i = 0; $i -lt 15; $i++) {
            Start-Sleep -Milliseconds 200
            if (Test-OpenerHealth) {
                $started = $true
                break
            }
        }
    }
}

$tok = if (Test-Path $tokenFile) { (Get-Content $tokenFile -Raw).Trim() } else { '' }
Write-Output "OK=$started"
Write-Output "PORT=$port"
if (-not $started) { exit 1 }

$allTargets = New-Object System.Collections.Generic.List[string]
foreach ($item in (@($Target) + @($ExtraTargets))) {
    if ([string]::IsNullOrWhiteSpace($item)) { continue }
    if ((Test-Path -LiteralPath $item) -or -not ($item -match ',')) {
        $allTargets.Add($item)
    } else {
        foreach ($part in ($item -split ',')) {
            $p = $part.Trim()
            if (-not [string]::IsNullOrWhiteSpace($p)) { $allTargets.Add($p) }
        }
    }
}

$didAction = $false
foreach ($raw in $allTargets) {
    $full = [System.IO.Path]::GetFullPath($raw)
    $enc = [uri]::EscapeDataString($full)
    $revealUrl = "http://127.0.0.1:$port/reveal?path=$enc&token=$tok"
    $isDir = Test-Path -LiteralPath $full -PathType Container
    $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
    $canOpen = (-not $isDir) -and (-not ($blockedOpenExts -contains $ext))
    $openUrl = "http://127.0.0.1:$port/open?path=$enc&token=$tok"

    if (-not $didAction -and ($Reveal -or $Open)) {
        $didAction = $true
        if ($Open -and $canOpen) {
            $res = Invoke-RestMethod -Uri "$openUrl&format=json" -TimeoutSec 8
            Write-Output "OPENED=$($res.ok)"
        } else {
            $res = Invoke-RestMethod -Uri "$revealUrl&format=json" -TimeoutSec 10
            $fg = if ($res.focus) { $res.focus.foreground } else { $false }
            Write-Output "REVEALED=$($res.ok) | FOREGROUND=$fg"
        }
    }

    Write-Output "TARGET=$full"
    if ($canOpen) {
        Write-Output "MD=[打开文件夹]($revealUrl) ｜ [默认软件打开]($openUrl)"
    } else {
        Write-Output "MD=[打开文件夹]($revealUrl)"
    }
}