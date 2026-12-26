@echo off
title CuePay Dev Server
cd /d "%~dp0"
if exist ".next" rmdir /s /q ".next"
echo Starting CuePay server on port 3000 (0.0.0.0)...
npm run dev
pause
