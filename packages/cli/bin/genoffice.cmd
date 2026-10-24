@echo off
rem Legacy genoffice alias for the nawa launcher for the packaged Windows app: <install>\resources\cli\nawa.cmd
setlocal
set "ELECTRON_RUN_AS_NODE=1"
if exist "%~dp0..\..\Nawa.exe" (
  "%~dp0..\..\Nawa.exe" "%~dp0nawa.cjs" %*
) else if exist "%~dp0..\..\GenOffice.exe" (
  "%~dp0..\..\GenOffice.exe" "%~dp0nawa.cjs" %*
) else if exist "%~dp0nawa.cjs" (
  node "%~dp0nawa.cjs" %*
) else (
  node "%~dp0..\dist\nawa.cjs" %*
)
endlocal & exit /b %errorlevel%
