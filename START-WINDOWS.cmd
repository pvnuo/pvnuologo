@echo off
setlocal
cd /d "%~dp0"
title All Updates Logo Studio
where node >nul 2>&1 || goto neednode
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" || goto neednode
if exist "%~dp0bin\ffmpeg.exe" set "PATH=%~dp0bin;%PATH%"
where ffmpeg >nul 2>&1 || goto needff
where ffprobe >nul 2>&1 || goto needff
set "HOST=127.0.0.1"
if not defined PORT set "PORT=3000"
echo Starting All Updates Logo Studio...
start "" /b powershell.exe -NoProfile -Command "$site='http://127.0.0.1:%PORT%'; for ($i=0; $i -lt 30; $i++) { try { $r=Invoke-RestMethod -Uri ($site+'/health') -TimeoutSec 1; if ($r.ok) { Start-Process $site; break } } catch { }; Start-Sleep -Milliseconds 450 }"
node server.js
if errorlevel 1 pause
exit /b
:neednode
echo Install Node.js 24 LTS and reopen this file.
echo Windows command: winget install --id OpenJS.NodeJS.LTS -e
pause
exit /b 1
:needff
echo FFmpeg and FFprobe must be on PATH or in the bin folder next to this file.
echo Windows command: winget install --id Gyan.FFmpeg -e
echo Then close and reopen your terminal.
pause
exit /b 1
