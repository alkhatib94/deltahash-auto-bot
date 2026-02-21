@echo off
title DeltaHash Bot - PM2 Logs
cd /d "%~dp0"

pm2 logs deltahash-bot
