@echo off
title DeltaHash Bot - PM2 Restart
cd /d "%~dp0"

pm2 restart deltahash-bot

echo.
echo Bot restarted.
pause
