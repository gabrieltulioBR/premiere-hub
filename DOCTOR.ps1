#requires -Version 5.1
[CmdletBinding()]
param()
Write-Host "Windows $([Environment]::OSVersion.Version) | PowerShell $($PSVersionTable.PSVersion)"
foreach ($name in @('node','npm.cmd','git','python','ffmpeg','ffprobe','yt-dlp','whisper-cli','deno','ghidraRun')) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { Write-Host "$name -> $($cmd.Source)" } else { Write-Host "$name -> ausente no PATH" }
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
