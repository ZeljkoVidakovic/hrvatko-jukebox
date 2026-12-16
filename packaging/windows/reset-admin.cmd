@echo off
cd /d "%~dp0"
if not exist "app\host\dist\reset-admin.js" (
  echo Reset admin password is missing from this install.
  pause
  exit /b 1
)
if exist "node\node.exe" (
  "node\node.exe" "app\host\dist\reset-admin.js"
) else (
  echo Node is missing from this install.
  pause
  exit /b 1
)
pause
