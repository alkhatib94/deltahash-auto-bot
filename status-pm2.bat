@echo off
title DeltaHash Bot - PM2 Status
cd /d "%~dp0"

pm2 status

echo.
pause
