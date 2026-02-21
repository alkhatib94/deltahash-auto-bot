# DeltaHash Auto Bot

Automated multi-account miner for DeltaHash with heartbeat monitoring, reconnect logic, and Telegram alerts.

## Features

- Multi-account support (`TOKEN_1..TOKEN_n`)
- Optional per-account proxies (`PROXY_1..PROXY_n`)
- WebSocket mining updates + heartbeat loop
- Jittered heartbeat scheduling to reduce request bursts
- Token validation at startup with invalid-token skipping
- Telegram status, epoch, daily, and error notifications
- Supervisor for failed miners with cooldown handling
- Runtime persistence and graceful shutdown

## Requirements

- Node.js 18+
- npm

## Install

```bash
npm install
```

## Configuration

Create `.env` in the project root and add your tokens:

```env
TOKEN_1=connect.sid=...
TOKEN_2=connect.sid=...
PROXY_1=http://user:pass@host:port
PROXY_2=http://user:pass@host:port

SKIP_INVALID_TOKENS=true
USE_PROXIES=true

HEARTBEAT_INTERVAL=30000
HEARTBEAT_JITTER_MS=15000
RETRY_DELAY=10000
START_DELAY=2000

TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_INTERVAL=3600000
TELEGRAM_EPOCH_SEND_ZERO=false
TELEGRAM_DEBUG=false

ZERO_EARN_HEARTBEAT_THRESHOLD=10
ZERO_EARN_RECYCLE_ENABLED=false
NO_BALANCE_ALERT_MINUTES=20
DEVICE_MISMATCH_DISABLE=true
```

## Run

```bash
npm start
```

PM2 (optional):

```bash
npm run dev:pm2
```

## Getting `connect.sid`

1. Login at `https://portal.deltahash.ai`
2. Open DevTools (`F12`)
3. Go to Application/Storage -> Cookies -> `https://portal.deltahash.ai`
4. Copy cookie value of `connect.sid`
5. Put it in `.env` as `TOKEN_n=connect.sid=...`

## Notes

- `401/403` means token expired/invalid and requires replacing `TOKEN_n`.
- `DEVICE_MISMATCH` means account must mine from its registered device type (or cloud miner).
- If rewards stall, use Telegram `/accounts` and inspect `NB:<minutes>` (no-balance window).

## Security

- Never commit `.env` or private keys.
- Keep tokens/proxies private.
- Rotate compromised tokens immediately.

## License

MIT
