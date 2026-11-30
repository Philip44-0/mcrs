@echo off
rem Starts MCRS from this folder (docs/deployment.md). Double-click it, or let Windows run it at
rem logon (Task Scheduler). The window shows the log; close it, or press Ctrl+C, to stop MCRS.
cd /d "%~dp0"
title MCRS
call npm start
if errorlevel 1 pause
