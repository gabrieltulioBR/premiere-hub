@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Premiere Hub - Central Dev e Publicacao

where.exe pwsh.exe >nul 2>&1
if not errorlevel 1 goto run_pwsh

where.exe powershell.exe >nul 2>&1
if errorlevel 1 goto no_powershell
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0premiere-hub-dev.ps1" %*
set "PH_EXIT=!ERRORLEVEL!"
goto finish

:run_pwsh
pwsh.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0premiere-hub-dev.ps1" %*
set "PH_EXIT=!ERRORLEVEL!"
goto finish

:no_powershell
echo PowerShell 7 ou Windows PowerShell 5.1 nao encontrado.
set "PH_EXIT=9009"

:finish
if not defined PH_DEV_NO_PAUSE pause
exit /b !PH_EXIT!
