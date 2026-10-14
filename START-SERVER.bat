@echo off
title Lab RMM Dashboard Server
color 0B
echo.
echo  ============================================
echo   Lab RMM Dashboard — PC Monitor
echo  ============================================
echo.
echo  Dashboard: http://10.102.11.213:3000
echo  Press Ctrl+C to stop the server
echo.
cd /d "%~dp0server"
set PATH=C:\Program Files\nodejs;%PATH%
node server.js
pause
