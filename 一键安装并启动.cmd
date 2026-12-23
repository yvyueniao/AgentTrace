@echo off
setlocal
chcp 65001 >nul
title AgentTrace Setup
set "ROOT=%~dp0"
set "NO_PAUSE="
call :check_args %*

set "BUNDLED_DIR=%ROOT%runtime\node"
set "BUNDLED_NODE=%BUNDLED_DIR%\node.exe"

if exist "%BUNDLED_NODE%" (
  "%BUNDLED_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0])>=20?0:1)" >nul 2>nul
  if not errorlevel 1 goto :run_bundled
)

where node >nul 2>nul
if not errorlevel 1 (
  node -e "process.exit(Number(process.versions.node.split('.')[0])>=20?0:1)" >nul 2>nul
  if not errorlevel 1 goto :run_system
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\install-node.ps1" -TargetDir "%BUNDLED_DIR%"
if errorlevel 1 (
  set "EXIT_CODE=%errorlevel%"
  goto :finish
)
if not exist "%BUNDLED_NODE%" (
  set "EXIT_CODE=1"
  goto :finish
)

:run_bundled
set "PATH=%BUNDLED_DIR%;%PATH%"
"%BUNDLED_NODE%" "%ROOT%scripts\setup.mjs" %*
set "EXIT_CODE=%errorlevel%"
goto :finish

:run_system
node "%ROOT%scripts\setup.mjs" %*
set "EXIT_CODE=%errorlevel%"
goto :finish

:finish
echo.
if not defined NO_PAUSE pause
exit /b %EXIT_CODE%

:check_args
if "%~1"=="" goto :eof
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"
shift
goto :check_args
