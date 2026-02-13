const axios = require('axios');
const WebSocket = require('ws');
require('dotenv').config();

const colors = {
  reset: "\x1b[0m", cyan: "\x1b[36m", green: "\x1b[32m",
  yellow: "\x1b[33m", red: "\x1b[31m", white: "\x1b[37m",
  bold: "\x1b[1m", magenta: "\x1b[35m",
};

const logger = {
  info: (msg) => console.log(`${colors.white}[✓] ${msg}${colors.reset}`),
  warn: (msg) => console.log(`${colors.yellow}[⚠] ${msg}${colors.reset}`),
  error: (msg) => console.log(`${colors.red}[✗] ${msg}${colors.reset}`),
  success: (msg) => console.log(`${colors.green}[✅] ${msg}${colors.reset}`),
  loading: (msg) => console.log(`${colors.cyan}[→] ${msg}${colors.reset}`),
  banner: () => {
    console.log(`${colors.cyan}${colors.bold}`);
    console.log(`--------------------------------------`);
    console.log(` DeltaHash Auto Bot - Airdrop Insiders`);
    console.log(`--------------------------------------${colors.reset}`);
  }
};

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0"
];

const getRandomUserAgent = () => USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class DeltaHashMiner {
  constructor(token, accountIndex) {
    this.token = token;
    this.accountIndex = accountIndex;
    this.baseURL = 'https://portal.deltahash.ai/api';
    this.wsURL = 'wss://portal.deltahash.ai/ws';
    this.ws = null;
    this.isConnected = false;
    this.isMining = false;
    this.userAgent = getRandomUserAgent();
    this.heartbeatInterval = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.userData = null;
  }

  getHeaders() {
    return {
      'accept': '*/*',
      'accept-language': 'en-US,en;q=0.8',
      'content-type': 'application/json',
      'sec-ch-ua': '"Not:A-Brand";v="99", "Brave";v="145", "Chromium";v="145"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'same-origin',
      'sec-gpc': '1',
      'cookie': `connect.sid=${this.token}`,
      'referer': 'https://portal.deltahash.ai/mining',
      'user-agent': this.userAgent
    };
  }

  async getUserInfo() {
    try {
      const response = await axios.get(`${this.baseURL}/auth/me`, {
        headers: this.getHeaders()
      });

      if (response.data && response.data.user) {
        this.userData = response.data.user;
        logger.success(`[Account ${this.accountIndex}] User Info Retrieved\n`);
        logger.loading(`Username        : ${this.userData.username}`);
        logger.loading(`Balance         : ${this.userData.balance.toFixed(6)}`);
        logger.loading(`Referral Code   : ${this.userData.referralCode}`);
        logger.loading(`Referral Count  : ${this.userData.referralCount}`);
        logger.loading(`Referral Earned : ${this.userData.totalReferralEarned.toFixed(6)}`);
        logger.loading(`Mining Streak   : ${this.userData.miningStreakDays}`);
        logger.loading(`Epochs Joined   : ${this.userData.totalEpochsParticipated}\n`);
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Failed to get user info: ${error.message}`);
      return false;
    }
  }

  async getMiningStatus() {
    try {
      const response = await axios.get(`${this.baseURL}/mining/status`, {
        headers: this.getHeaders()
      });

      if (response.data) {
        return response.data;
      }
      return null;
    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Failed to get mining status: ${error.message}`);
      return null;
    }
  }

  async connectMining() {
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/connect`,
        {},
        { headers: this.getHeaders() }
      );

      if (response.data && response.data.success) {
        this.isConnected = true;
        this.isMining = true;
        logger.success(`[Account ${this.accountIndex}] Mining connected! Epoch: ${response.data.epochNumber}`);
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Failed to connect mining: ${error.message}`);
      return false;
    }
  }

  async disconnectMining() {
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/disconnect`,
        null,
        { headers: this.getHeaders() }
      );

      if (response.data && response.data.success) {
        this.isConnected = false;
        this.isMining = false;
        logger.info(`[Account ${this.accountIndex}] Mining disconnected`);
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Failed to disconnect mining: ${error.message}`);
      return false;
    }
  }

  async sendHeartbeat() {
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/heartbeat`,
        {},
        { headers: this.getHeaders() }
      );

      if (response.data && response.data.success) {
        const timestamp = new Date().toLocaleTimeString();
        logger.info(
          `[Account ${this.accountIndex}] ${colors.green}♥${colors.reset} Heartbeat sent | ` +
          `Epoch: ${response.data.epochNumber} | ` +
          `Earned: ${colors.yellow}${response.data.tokensEarned.toFixed(6)}${colors.reset} | ` +
          `Balance: ${colors.green}${response.data.newBalance.toFixed(6)}${colors.reset} | ` +
          `${colors.cyan}${timestamp}${colors.reset}`
        );
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Heartbeat failed: ${error.message}`);
      return false;
    }
  }

  startHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }

    this.heartbeatInterval = setInterval(async () => {
      if (this.isMining) {
        await this.sendHeartbeat();
      }
    }, 30000);

    logger.info(`[Account ${this.accountIndex}] Heartbeat monitor started (30s interval)`);
  }

  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
      logger.info(`[Account ${this.accountIndex}] Heartbeat monitor stopped`);
    }
  }

  connectWebSocket() {
    try {
      this.ws = new WebSocket(this.wsURL, {
        headers: {
          'cookie': `connect.sid=${this.token}`,
          'user-agent': this.userAgent
        }
      });

      this.ws.on('open', () => {
        logger.success(`[Account ${this.accountIndex}] WebSocket connected`);
        this.reconnectAttempts = 0;
      });

      this.ws.on('message', (data) => {
        try {
          const message = JSON.parse(data);
          
          if (message.type === 'mining_update') {
            const dthAmount = (message.data.activeMiners * 0.32 * 1.6).toFixed(2);
            logger.info(
              `[Account ${this.accountIndex}] Mining Update | ` +
              `Epoch: ${message.data.epochNumber} | ` +
              `Active Miners: ${message.data.activeMiners} - ${dthAmount} DTH`
            );
          } else if (message.type === 'wave_update') {
          }
        } catch (e) {
        }
      });

      this.ws.on('error', (error) => {
        logger.error(`[Account ${this.accountIndex}] WebSocket error: ${error.message}`);
      });

      this.ws.on('close', () => {
        logger.warn(`[Account ${this.accountIndex}] WebSocket disconnected`);
        this.handleReconnect();
      });

    } catch (error) {
      logger.error(`[Account ${this.accountIndex}] Failed to connect WebSocket: ${error.message}`);
      this.handleReconnect();
    }
  }

  async handleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error(`[Account ${this.accountIndex}] Max reconnect attempts reached. Restarting mining...`);
      this.reconnectAttempts = 0;
      await this.stopMining();
      await delay(5000);
      await this.startMining();
      return;
    }

    this.reconnectAttempts++;
    const waitTime = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    logger.warn(`[Account ${this.accountIndex}] Reconnecting in ${waitTime/1000}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
    
    await delay(waitTime);
    this.connectWebSocket();
  }

  async startMining() {
    logger.loading(`[Account ${this.accountIndex}] Starting mining process...`);

    const userInfoSuccess = await this.getUserInfo();
    if (!userInfoSuccess) {
      logger.error(`[Account ${this.accountIndex}] Failed to retrieve user info. Retrying in 10s...`);
      await delay(10000);
      return this.startMining();
    }

    await delay(1000);

    const status = await this.getMiningStatus();
    if (status) {
      logger.info(`[Account ${this.accountIndex}] Current mining speed: ${status.miningSpeed} | Multiplier: ${status.multiplier}x`);
    }

    await delay(1000);

    const connectSuccess = await this.connectMining();
    if (!connectSuccess) {
      logger.error(`[Account ${this.accountIndex}] Failed to connect mining. Retrying in 10s...`);
      await delay(10000);
      return this.startMining();
    }

    await delay(1000);

    this.startHeartbeat();

    this.connectWebSocket();

    logger.success(`[Account ${this.accountIndex}] Mining started successfully!`);
  }

  async stopMining() {
    logger.loading(`[Account ${this.accountIndex}] Stopping mining...`);
    
    this.stopHeartbeat();
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    await this.disconnectMining();
    
    logger.info(`[Account ${this.accountIndex}] Mining stopped`);
  }
}

async function main() {
  logger.banner();

  const tokens = [];
  let tokenIndex = 1;
  
  while (process.env[`TOKEN_${tokenIndex}`]) {
    let token = process.env[`TOKEN_${tokenIndex}`].trim();
    if (token && !token.startsWith('#')) {
      if (token.startsWith('connect.sid=')) {
        token = token.replace('connect.sid=', '');
      }
      tokens.push(token);
    }
    tokenIndex++;
  }

  if (tokens.length === 0) {
    logger.error('No tokens found in .env file!');
    logger.info('Please add tokens in format: TOKEN_1=connect.sid=s%3A...');
    process.exit(1);
  }

  logger.success(`Found ${tokens.length} account(s) to mine`);

  const miners = tokens.map((token, index) => new DeltaHashMiner(token, index + 1));

  for (const miner of miners) {
    await miner.startMining();
    await delay(2000);
  }

  logger.success('All accounts are now mining! Press Ctrl+C to stop.');

  process.on('SIGINT', async () => {
    console.log('\n');
    logger.warn('Shutting down...');
    
    for (const miner of miners) {
      await miner.stopMining();
    }
    
    logger.info('All miners stopped. Goodbye!');
    process.exit(0);
  });
}

main().catch((error) => {
  logger.error(`Fatal error: ${error.message}`);
  process.exit(1);
});