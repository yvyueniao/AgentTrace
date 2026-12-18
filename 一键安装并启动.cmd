@echo off
setlocal
chcp 65001 >nul
title AgentTrace Setup
set "ROOT=%~dp0"
set "NO_PAUSE="
call :check_args %*

where node >nul 2>nul
if errorlevel 1 goto :need_node

node "%ROOT%scripts\setup.mjs" %*
set "EXIT_CODE=%errorlevel%"
echo.
if not defined NO_PAUSE pause
exit /b %EXIT_CODE%

:need_node
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\install-node.ps1"
set "EXIT_CODE=%errorlevel%"
echo.
if not defined NO_PAUSE pause
exit /b %EXIT_CODE%

:check_args
if "%~1"=="" goto :eof
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"
shift
goto :check_args
