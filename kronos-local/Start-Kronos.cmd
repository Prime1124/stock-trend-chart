@echo off
setlocal
cd /d "%~dp0"
title Kronos-base - Prime1124
if not exist "runtime\python.exe" (
  echo Extract the entire ZIP first. Do not run from the ZIP preview.
  pause
  exit /b 1
)
chcp 65001 >nul
"runtime\python.exe" -B -X utf8 -u "bootstrap.py"
if errorlevel 1 pause
