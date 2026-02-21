@echo off
title DeltaHash Bot - PM2 Stop
cd /d "%~dp0"

pm2 stop deltahash-bot

echo.
echo Bot stopped.
pause
