# DeltaHash Testnet Auto Mining Bot

Automated mining bot for DeltaHash Testnet by Airdrop Insiders.

## Features

- ✅ Multi-account support
- ✅ Automatic mining with continuous heartbeat
- ✅ Real-time WebSocket updates
- ✅ Auto-reconnect on disconnect
- ✅ Beautiful colored console output
- ✅ User info display before mining
- ✅ Mining status and balance tracking
- ✅ Graceful shutdown handling

## Requirements

- Node.js v16 or higher
- npm or yarn

## Installation

1. Clone or download this repository

2. Install dependencies:
```bash
npm install
```

3. Configure your tokens:
```bash
cp .env.example .env
```

4. Edit `.env` file and add your DeltaHash session tokens

## Getting Your Token

1. Go to https://portal.deltahash.ai and login
2. Open Developer Tools (Press F12)
3. Go to **Application** tab (Chrome) or **Storage** tab (Firefox)
4. Click on **Cookies** → `https://portal.deltahash.ai`
5. Find `connect.sid` cookie and copy its **Value**
6. Paste the entire value into `.env` file with format: `TOKEN_1=connect.sid=VALUE`

Example:
```env
TOKEN_1=connect.sid=s%
TOKEN_2=connect.sid=s%
```

## Usage

Start the bot:
```bash
npm start
```

or

```bash
node deltahash-bot.js
```

To stop the bot, press `Ctrl+C`

## Features Details

### User Information Display
Shows complete user data before starting mining:
- Username
- Current balance
- Referral code
- Referral count and earnings
- Mining streak
- Total epochs participated

### Mining Status
Real-time mining information:
- Heartbeat every 30 seconds
- Current epoch number
- Tokens earned per heartbeat
- Updated balance
- Active miners count
- Timestamp

### Auto-Reconnect
- Automatically reconnects if WebSocket disconnects
- Exponential backoff retry strategy
- Maximum 5 reconnection attempts before restarting
- Reconnects if mining connection drops

### Multi-Account Support
- Run multiple accounts simultaneously
- Each account has independent mining process
- 2-second delay between account startups

## Troubleshooting

**Bot won't start:**
- Make sure you have added valid tokens in `.env`
- Check if Node.js is properly installed: `node --version`
- Try reinstalling dependencies: `rm -rf node_modules && npm install`

**Mining not working:**
- Verify your token is valid (not expired)
- Check your internet connection
- Make sure you're logged in on DeltaHash website

**Connection issues:**
- Bot will auto-reconnect up to 5 times
- If issues persist, restart the bot
- Check if DeltaHash API is accessible

## Security Warning

⚠️ **NEVER share your tokens/cookies with anyone!**
⚠️ **Keep your .env file private!**
⚠️ **Add .env to .gitignore if using version control**

## Disclaimer

This bot is for educational purposes only. Use at your own risk. The developers are not responsible for any account bans or issues that may occur from using this bot.

## Support

For issues or questions, please check:
- DeltaHash Official: https://deltahash.ai
- Telegram: [\[Airdrop Insiders\]](https://t.me/AirdropInsiderID)

## License

MIT License - Feel free to modify and distribute.

---

**Made with ❤️ by Airdrop Insiders**
