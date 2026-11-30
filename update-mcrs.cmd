@echo off
rem Updates MCRS to the newest release, then starts it (docs/deployment.md, "Updates").
rem Close the MCRS window first. Back to an older version: update-mcrs.cmd --version v1.0.0
cd /d "%~dp0"
title MCRS update
node tools\update.mjs %*
if errorlevel 1 (
  echo.
  echo The update did not complete. MCRS was not started. See the message above and
  echo docs\deployment.md, "Updates"; the database was backed up into the backups folder.
  pause
  exit /b 1
)
if /i "%~1"=="--check" (
  pause
  exit /b 0
)
call start-mcrs.cmd
