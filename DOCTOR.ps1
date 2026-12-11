#requires -Version 5.1
[CmdletBinding()]
param()
Write-Host "Windows $([Environment]::OSVersion.Version) | PowerShell $($PSVersionTable.PSVersion)"
$installed = Join-Path $env:APPDATA 'Adobe\CEP\extensions\PremiereHub'
$bins = @( (Join-Path $installed 'bin'), (Join-Path $PSScriptRoot 'PremiereHub\bin') )
foreach ($name in @('node','npm.cmd','git','python','ffmpeg','ffprobe','yt-dlp','whisper-cli','deno','ghidraRun')) {
    $found = $null
    foreach ($bin in $bins) {
        $candidate = Join-Path $bin ($name + '.exe')
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { $found = $candidate; break }
    }
    if (!$found) { $found = (Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
    if (!$found) { Write-Host "$name -> ausente nos caminhos consultados"; continue }
    if ($name -in @('ghidraRun','whisper-cli')) {
        $version = (Get-Item -LiteralPath $found).VersionInfo.ProductVersion
        if (!$version) { $version = 'versao indisponivel nos metadados' }
    } else {
        $option = if ($name -in @('ffmpeg','ffprobe')) { '-version' } else { '--version' }
        try {
            $lines = & $found $option 2>&1
            if ($LASTEXITCODE -ne 0) { throw "codigo $LASTEXITCODE" }
            $version = $lines | Select-Object -First 1
        } catch { $version = "falha ao executar: $($_.Exception.Message)" }
    }
    Write-Host "$name -> $found ($version)"
}
foreach ($root in @((Join-Path $PSScriptRoot 'PremiereHub'), (Join-Path $env:APPDATA 'Adobe\CEP\extensions\PremiereHub'))) {
    Get-ChildItem -LiteralPath (Join-Path $root 'bin') -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '\.(exe|bin)$' } | Select-Object FullName, Length | Format-Table -AutoSize
}
Get-ChildItem -LiteralPath (Join-Path $env:ProgramFiles 'Adobe') -Directory -Filter '*Premiere*' -ErrorAction SilentlyContinue |
    ForEach-Object {
        $exe = Get-Item -LiteralPath (Join-Path $_.FullName 'Adobe Premiere Pro.exe') -ErrorAction SilentlyContinue
        [pscustomobject]@{ Directory = $_.FullName; Version = $exe.VersionInfo.ProductVersion }
    } | Format-Table -AutoSize
foreach ($class in @('Win32_Processor','Win32_VideoController','Win32_ComputerSystem')) {
    try { Get-CimInstance $class -ErrorAction Stop | Select-Object Name, NumberOfLogicalProcessors, TotalPhysicalMemory | Format-Table -AutoSize }
    catch { Write-Warning "$class indisponivel: $($_.Exception.Message)" }
}
Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | Format-Table -AutoSize
