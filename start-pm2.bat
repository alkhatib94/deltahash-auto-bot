@echo off
title DeltaHash Bot - PM2 Start
cd /d "%~dp0"

echo ========================================
echo   DeltaHash Bot - PM2
echo ========================================
echo.

pm2 start ecosystem.config.cjs

echo.
echo Bot started! Running in background.
echo You can close this window - bot keeps running.
echo.
echo Batch files:
echo   status-pm2.bat  - Check if bot is running
echo   logs-pm2.bat    - View live logs (Ctrl+C to exit)
echo   restart-pm2.bat - Restart bot
echo   stop-pm2.bat    - Stop bot
echo.
pause
