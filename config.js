require('dotenv').config();

const config = {
  HEARTBEAT_INTERVAL: parseInt(process.env.HEARTBEAT_INTERVAL, 10) || 30000,
  HEARTBEAT_JITTER_MS: parseInt(process.env.HEARTBEAT_JITTER_MS, 10) || 15000,
  MAX_RECONNECT_ATTEMPTS: parseInt(process.env.MAX_RECONNECT_ATTEMPTS, 10) || 5,
  RETRY_DELAY: parseInt(process.env.RETRY_DELAY, 10) || 10000,
  START_DELAY: parseInt(process.env.START_DELAY, 10) || 2000,
  SKIP_INVALID_TOKENS: process.env.SKIP_INVALID_TOKENS === 'true',
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || '',
  TELEGRAM_INTERVAL: parseInt(process.env.TELEGRAM_INTERVAL, 10) || 3600000,
  TELEGRAM_EPOCH_INTERVAL: parseInt(process.env.TELEGRAM_EPOCH_INTERVAL, 10) || 600000,
  TELEGRAM_EPOCH_SEND_ZERO: process.env.TELEGRAM_EPOCH_SEND_ZERO === 'true',
  TELEGRAM_DEBUG: process.env.TELEGRAM_DEBUG === 'true',
  PM2_APP_NAME: process.env.PM2_APP_NAME || 'deltahash-bot',
  FATAL_COOLDOWN_MS: parseInt(process.env.FATAL_COOLDOWN_MS, 10) || 1800000,
  SUPERVISOR_INTERVAL: parseInt(process.env.SUPERVISOR_INTERVAL, 10) || 30000,
  RUNTIME_STORE_INTERVAL: parseInt(process.env.RUNTIME_STORE_INTERVAL, 10) || 30000
};

module.exports = config;
