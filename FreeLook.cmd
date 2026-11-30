@echo off
rem Startet FreeLook aus dem Quelltext. Ruft npm.cmd auf und nicht npm:
rem In der PowerShell ist "npm" das Skript npm.ps1, und das sperrt Windows,
rem solange die Ausfuehrung von Skripten abgeschaltet ist.
cd /d "%~dp0"

where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte Node.js 24 installieren.
  pause
  exit /b 1
)

if not exist "node_modules\electron\package.json" (
  call npm.cmd install
  if errorlevel 1 goto fehler
)
if not exist "node_modules\electron\dist\electron.exe" (
  call node "node_modules\electron\install.js"
  if errorlevel 1 goto fehler
)

call npm.cmd start
if errorlevel 1 goto fehler
exit /b 0

:fehler
echo.
echo FreeLook konnte nicht gestartet werden. Die Meldung steht oben.
pause
exit /b 1
