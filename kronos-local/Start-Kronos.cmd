@echo off
setlocal
cd /d "%~dp0"
title Kronos-base - Prime1124 - v3.2
if not exist "runtime\python.exe" (
  echo Extract the entire ZIP first. Do not run from the ZIP preview.
  pause
  exit /b 1
)
chcp 65001 >nul
if exist "web_update.py" (
  "runtime\python.exe" -B -X utf8 -u "web_update.py"
  if errorlevel 2 exit /b 2
)
"runtime\python.exe" -B -X utf8 -u "bootstrap.py"
if errorlevel 1 pause
