@echo off
setlocal
cd /d "%~dp0"
set "MPV_PATH=%~dp0bin\mpv.exe"
set "FFMPEG_PATH=%~dp0bin\ffmpeg.exe"
"%~dp0node\node.exe" "%~dp0app\host\dist\main.js"
