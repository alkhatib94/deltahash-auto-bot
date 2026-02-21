const { exec } = require('child_process');
const axios = require('axios');
const WebSocket = require('ws');
const { ProxyAgent } = require('proxy-agent');
const config = require('./config');
const stats = require('./utils/stats');
const logger = require('./utils/logger');
const telegram = require('./utils/telegram');
const runtimeStore = require('./utils/runtimeStore');
const { colors } = require('./utils/logger');

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0"
];

const getRandomUserAgent = () => USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const ZERO_EARN_HEARTBEAT_THRESHOLD = Math.max(1, parseInt(process.env.ZERO_EARN_HEARTBEAT_THRESHOLD, 10) || 10);
const ZERO_EARN_RECYCLE_ENABLED = process.env.ZERO_EARN_RECYCLE_ENABLED === 'true';
const NO_BALANCE_ALERT_MINUTES = Math.max(0, parseInt(process.env.NO_BALANCE_ALERT_MINUTES, 10) || 20);
const DEVICE_MISMATCH_DISABLE = process.env.DEVICE_MISMATCH_DISABLE !== 'false';
const epochTracker = {
  currentEpochNumber: null
};

function handleEpochTransition(nextEpochNumber) {
  if (!Number.isFinite(nextEpochNumber)) return;
  if (epochTracker.currentEpochNumber === null) {
    epochTracker.currentEpochNumber = nextEpochNumber;
    return;
  }
  if (nextEpochNumber !== epochTracker.currentEpochNumber) {
    telegram.notifyEpochSummary(epochTracker.currentEpochNumber);
    stats.resetPeriodStats();
    epochTracker.currentEpochNumber = nextEpochNumber;
  }
}

const MINER_STATES = {
  INIT: 'INIT',
  CONNECTING: 'CONNECTING',
  MINING: 'MINING',
  DEGRADED: 'DEGRADED',
  FATAL: 'FATAL',
  COOLDOWN: 'COOLDOWN',
  STOPPED: 'STOPPED'
};

class DeltaHashMiner {
  constructor(token, accountIndex, proxy, tokenSlot = null) {
    this.token = token;
    this.accountIndex = accountIndex;
    this.tokenSlot = Number.isFinite(Number(tokenSlot)) ? Number(tokenSlot) : accountIndex;
    this.proxy = proxy && proxy.trim() ? proxy.trim() : null;
    this.baseURL = 'https://portal.deltahash.ai/api';
    this.wsURL = 'wss://portal.deltahash.ai/ws';
    this.ws = null;
    this.isConnected = false;
    this.isMining = false;
    this.userAgent = getRandomUserAgent();
    this.heartbeatInterval = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = config.MAX_RECONNECT_ATTEMPTS;
    this.userData = null;
    this.agent = this.proxy ? new ProxyAgent(this.proxy) : null;
    this.heartbeatFailures = 0;
    this.heartbeatFailureAlertSent = false;
    this.heartbeatInFlight = false;
    this.zeroEarnStreak = 0;
    this.fatalErrorCode = null;
    this.lastConnectReason = null;
    this.recycleCount = 0;
    this.cooldownUntil = null;
    this.isStarting = false;
    this.state = MINER_STATES.INIT;
    this.isStopping = false;
    this.reconnectTimeout = null;
    this.lastKnownBalance = null;
    this.lastBalanceIncreaseAt = Date.now();
    this.noBalanceAlertSent = false;
  }

  setState(nextState, reason = '') {
    if (this.state === nextState) return;
    const prev = this.state;
    this.state = nextState;
    if (reason) {
      logger.info(`[${this.getDisplayName()}] State ${prev} -> ${nextState} (${reason})`);
    } else {
      logger.info(`[${this.getDisplayName()}] State ${prev} -> ${nextState}`);
    }
  }

  classifyConnectError(error) {
    const status = error.response?.status;
    const code = error.code || '';
    const raw = error.response?.data;
    const detail = String(typeof raw === 'string' ? raw : (raw?.message || raw?.error || '')).toLowerCase();

    if (status === 400 && detail.includes('device mismatch')) {
      return { retryable: false, code: 'DEVICE_MISMATCH' };
    }
    if (status === 401 || status === 403) {
      return { retryable: false, code: 'AUTH' };
    }
    if (status === 429 || status >= 500) {
      return { retryable: true, code: 'SERVER' };
    }
    if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'ECONNRESET') {
      return { retryable: true, code: 'NETWORK' };
    }
    if (String(code).includes('PROXY')) {
      return { retryable: true, code: 'PROXY' };
    }
    return { retryable: true, code: 'UNKNOWN' };
  }

  getAxiosConfig() {
    const base = { headers: this.getHeaders() };
    if (this.agent) {
      base.httpsAgent = this.agent;
      base.httpAgent = this.agent;
      base.proxy = false;
    }
    return base;
  }

  getDisplayName() {
    return this.userData?.username || `Account ${this.accountIndex}`;
  }

  getTokenKey() {
    return `TOKEN_${this.tokenSlot}`;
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

  async validateToken() {
    try {
      const response = await axios.get(`${this.baseURL}/auth/me`, this.getAxiosConfig());
      if (response.data && response.data.user) {
        this.userData = response.data.user;
        // Keep balance baseline in sync even when startMining skips getUserInfo.
        this.lastKnownBalance = Number(this.userData?.balance ?? 0);
        this.lastBalanceIncreaseAt = Date.now();
        this.noBalanceAlertSent = false;
        return { valid: true };
      }
      return { valid: false, reason: 'no_user_data' };
    } catch (error) {
      const status = error.response?.status;
      const code = error.code;
      if (status === 401 || status === 403) return { valid: false, reason: 'token_expired' };
      if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') return { valid: false, reason: 'connection_error' };
      if (code === 'ECONNRESET' || code?.includes('PROXY')) return { valid: false, reason: 'proxy_error' };
      return { valid: false, reason: 'unknown' };
    }
  }

  async getUserInfo() {
    try {
      const response = await axios.get(`${this.baseURL}/auth/me`, this.getAxiosConfig());

      if (response.data && response.data.user) {
        this.userData = response.data.user;
        this.lastKnownBalance = Number(this.userData?.balance ?? 0);
        this.lastBalanceIncreaseAt = Date.now();
        this.noBalanceAlertSent = false;
        logger.success(`[${this.getDisplayName()}] User Info Retrieved\n`);
        logger.loading(`Username        : ${this.userData?.username}`);
        logger.loading(`Balance         : ${(this.userData?.balance ?? 0).toFixed(6)}`);
        logger.loading(`Referral Code   : ${this.userData?.referralCode}`);
        logger.loading(`Referral Count  : ${this.userData?.referralCount}`);
        logger.loading(`Referral Earned : ${(this.userData?.totalReferralEarned ?? 0).toFixed(6)}`);
        logger.loading(`Mining Streak   : ${this.userData?.miningStreakDays}`);
        logger.loading(`Epochs Joined   : ${this.userData?.totalEpochsParticipated}\n`);
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`[${this.getDisplayName()}] Failed to get user info: ${error.message}`);
      return false;
    }
  }

  async getMiningStatus() {
    try {
      const response = await axios.get(`${this.baseURL}/mining/status`, this.getAxiosConfig());

      if (response.data) {
        return response.data;
      }
      return null;
    } catch (error) {
      logger.error(`[${this.getDisplayName()}] Failed to get mining status: ${error.message}`);
      return null;
    }
  }

  async connectMining() {
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/connect`,
        {},
        this.getAxiosConfig()
      );

      if (response.data && response.data.success) {
        this.isConnected = true;
        this.isMining = true;
        this.fatalErrorCode = null;
        this.lastConnectReason = null;
        this.noBalanceAlertSent = false;
        logger.success(`[${this.getDisplayName()}] Mining connected! Epoch: ${response.data.epochNumber}`);
        return { success: true, retryable: true };
      }
      this.lastConnectReason = 'connect_failed';
      return { success: false, retryable: true, reason: 'connect_failed' };
    } catch (error) {
      const status = error.response?.status;
      const body = error.response?.data;
      const detail = body && (typeof body === 'string' ? body : (body.message || body.error || JSON.stringify(body)));
      const classification = this.classifyConnectError(error);
      if (!classification.retryable) {
        this.fatalErrorCode = classification.code;
      }
      this.lastConnectReason = classification.code;
      const msg = detail
        ? `[${this.getDisplayName()}] Failed to connect mining: ${error.message} (${status || 'no status'}) - ${detail}`
        : `[${this.getDisplayName()}] Failed to connect mining: ${error.message}`;
      logger.error(`${msg} [${classification.code}]`);
      return { success: false, retryable: classification.retryable, reason: classification.code };
    }
  }

  async disconnectMining(isShutdown = false) {
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/disconnect`,
        null,
        this.getAxiosConfig()
      );

      if (response.data && response.data.success) {
        this.isConnected = false;
        this.isMining = false;
        logger.info(`[${this.getDisplayName()}] Mining disconnected`);
        return true;
      }
      return false;
    } catch (error) {
      const msg = `[${this.getDisplayName()}] Failed to disconnect mining: ${error.message}`;
      if (isShutdown) {
        logger.warn(msg);
      } else {
        logger.error(msg);
      }
      return false;
    }
  }

  async sendHeartbeat() {
    if (this.heartbeatInFlight) return false;
    this.heartbeatInFlight = true;
    try {
      const response = await axios.post(
        `${this.baseURL}/mining/heartbeat`,
        {},
        this.getAxiosConfig()
      );

      if (response.data && response.data.success) {
        this.heartbeatFailures = 0;
        const apiEarned = Number(response.data.tokensEarned ?? 0);
        const prevBalance = Number(this.lastKnownBalance ?? 0);
        const nextBalance = Number(response.data.newBalance ?? this.lastKnownBalance ?? 0);
        let earned = Number.isFinite(apiEarned) ? apiEarned : 0;
        const balanceDelta = (Number.isFinite(prevBalance) && Number.isFinite(nextBalance)) ? (nextBalance - prevBalance) : 0;
        if (earned <= 0 && balanceDelta > 0) {
          earned = balanceDelta;
        }
        if (Number.isFinite(nextBalance)) this.lastKnownBalance = nextBalance;
        if (balanceDelta > 0) {
          this.lastBalanceIncreaseAt = Date.now();
          this.noBalanceAlertSent = false;
        } else if (
          this.isMining &&
          NO_BALANCE_ALERT_MINUTES > 0 &&
          !this.noBalanceAlertSent &&
          (Date.now() - this.lastBalanceIncreaseAt) >= (NO_BALANCE_ALERT_MINUTES * 60000)
        ) {
          this.noBalanceAlertSent = true;
          telegram.notifyError(`${this.getDisplayName()}: no balance increase for ${NO_BALANCE_ALERT_MINUTES}m (Epoch ${response.data.epochNumber})`);
        }
        stats.recordHeartbeat(this.accountIndex, earned);
        handleEpochTransition(Number(response.data.epochNumber));
        if (earned <= 0) {
          this.zeroEarnStreak += 1;
        } else {
          this.zeroEarnStreak = 0;
        }
        const timestamp = new Date().toLocaleTimeString();
        logger.info(
          `[${this.getDisplayName()}] ${colors.green}♥${colors.reset} Heartbeat sent | ` +
          `Epoch: ${response.data.epochNumber} | ` +
          `Earned: ${colors.yellow}${earned.toFixed(6)}${colors.reset} | ` +
          `Balance: ${colors.green}${nextBalance.toFixed(6)}${colors.reset} | ` +
          `${colors.cyan}${timestamp}${colors.reset}`
        );

        if (ZERO_EARN_RECYCLE_ENABLED && this.zeroEarnStreak >= ZERO_EARN_HEARTBEAT_THRESHOLD) {
          logger.warn(
            `[${this.getDisplayName()}] Zero-earn streak reached ${this.zeroEarnStreak}. Recycling miner connection...`
          );
          this.setState(MINER_STATES.DEGRADED, 'zero-earn streak');
          this.zeroEarnStreak = 0;
          this.recycleCount += 1;
          this.stopHeartbeat();
          await this.disconnectMining();
          await delay(1500);
          if (!this.isStopping) {
            const reconnectResult = await this.connectMining();
            if (!reconnectResult.success && !reconnectResult.retryable) {
              logger.error(
                `[${this.getDisplayName()}] Stopping miner after fatal reconnect error: ${reconnectResult.reason}`
              );
              this.isMining = false;
              this.isConnected = false;
              this.cooldownUntil = Date.now() + config.FATAL_COOLDOWN_MS;
              this.setState(MINER_STATES.FATAL, reconnectResult.reason);
            }
          }
          if (!this.isStopping && this.isMining) {
            this.setState(MINER_STATES.MINING, 'recycled');
            this.startHeartbeat();
          }
        }

        return true;
      }
      return false;
    } catch (error) {
      this.heartbeatFailures++;
      const status = error.response?.status;
      logger.error(`[${this.getDisplayName()}] Heartbeat failed: ${error.message}`);
      if (status === 401 || status === 403) {
        this.fatalErrorCode = 'AUTH';
        this.isMining = false;
        this.isConnected = false;
        this.cooldownUntil = null;
        this.stopHeartbeat();
        this.setState(MINER_STATES.FATAL, 'AUTH');
        telegram.notifyError(`${this.getDisplayName()}: session expired (HTTP ${status}). Update ${this.getTokenKey()}.`);
        return false;
      }
      this.setState(MINER_STATES.DEGRADED, 'heartbeat failure');
      if (this.heartbeatFailures >= 3 && !this.heartbeatFailureAlertSent) {
        this.heartbeatFailureAlertSent = true;
        telegram.notifyError(`${this.getDisplayName()}: repeated heartbeat failures (${this.heartbeatFailures}x)`);
      }
      return false;
    } finally {
      this.heartbeatInFlight = false;
    }
  }

  startHeartbeat() {
    if (this.heartbeatInterval) {
      clearTimeout(this.heartbeatInterval);
    }

    const scheduleNext = () => {
      const jitter = Math.floor((Math.random() * 2 - 1) * config.HEARTBEAT_JITTER_MS);
      const waitMs = Math.max(5000, config.HEARTBEAT_INTERVAL + jitter);
      this.heartbeatInterval = setTimeout(async () => {
        if (this.isMining) {
          await this.sendHeartbeat();
          scheduleNext();
        }
      }, waitMs);
    };

    scheduleNext();

    logger.info(`[${this.getDisplayName()}] Heartbeat monitor started (${config.HEARTBEAT_INTERVAL / 1000}s ± ${config.HEARTBEAT_JITTER_MS / 1000}s)`);
  }

  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearTimeout(this.heartbeatInterval);
      this.heartbeatInterval = null;
      logger.info(`[${this.getDisplayName()}] Heartbeat monitor stopped`);
    }
  }

  connectWebSocket() {
    if (this.isStopping || !this.isMining) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const wsOptions = {
        headers: {
          'cookie': `connect.sid=${this.token}`,
          'user-agent': this.userAgent
        }
      };
      if (this.agent) {
        wsOptions.agent = this.agent;
      }
      this.ws = new WebSocket(this.wsURL, wsOptions);

      this.ws.on('open', () => {
        logger.success(`[${this.getDisplayName()}] WebSocket connected`);
        this.reconnectAttempts = 0;
        if (this.isMining) this.setState(MINER_STATES.MINING, 'ws open');
      });

      this.ws.on('message', (data) => {
        try {
          const raw = typeof data === 'string' ? data : data.toString('utf8');
          const message = JSON.parse(raw);
          
          if (message.type === 'mining_update') {
            const dthAmount = (message.data.activeMiners * 0.32 * 1.6).toFixed(2);
            logger.info(
              `[${this.getDisplayName()}] Mining Update | ` +
              `Epoch: ${message.data.epochNumber} | ` +
              `Active Miners: ${message.data.activeMiners} - ${dthAmount} DTH`
            );
          } else if (message.type === 'wave_update') {
          }
        } catch (e) {
          logger.warn(`[${this.getDisplayName()}] WebSocket message parse failed: ${e.message}`);
        }
      });

      this.ws.on('error', (error) => {
        logger.error(`[${this.getDisplayName()}] WebSocket error: ${error.message}`);
      });

      this.ws.on('close', () => {
        logger.warn(`[${this.getDisplayName()}] WebSocket disconnected`);
        this.ws = null;
        if (!this.isStopping && this.isMining) {
          this.handleReconnect();
        }
      });

    } catch (error) {
      logger.error(`[${this.getDisplayName()}] Failed to connect WebSocket: ${error.message}`);
      this.handleReconnect();
    }
  }

  async handleReconnect() {
    if (this.isStopping || !this.isMining) return;
    this.setState(MINER_STATES.DEGRADED, 'ws reconnect');
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error(`[${this.getDisplayName()}] Max reconnect attempts reached. Restarting mining...`);
      this.reconnectAttempts = 0;
      await this.stopMining();
      await delay(5000);
      if (!this.isStopping) {
        await this.startMining();
      }
      return;
    }

    this.reconnectAttempts++;
    const waitTime = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    logger.warn(`[${this.getDisplayName()}] Reconnecting in ${waitTime/1000}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
    
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connectWebSocket();
    }, waitTime);
  }

  async startMining() {
    if (this.isStarting || this.isStopping) return;
    if (this.cooldownUntil && Date.now() < this.cooldownUntil) {
      this.setState(MINER_STATES.COOLDOWN, `until ${new Date(this.cooldownUntil).toISOString()}`);
      return;
    }

    this.isStarting = true;
    this.isStopping = false;
    this.setState(MINER_STATES.CONNECTING);
    logger.loading(`[${this.getDisplayName()}] Starting mining process...`);

    try {
      while (!this.userData && !this.isStopping) {
        const userInfoSuccess = await this.getUserInfo();
        if (userInfoSuccess) break;
        logger.error(`[${this.getDisplayName()}] Failed to retrieve user info. Retrying in ${config.RETRY_DELAY / 1000}s...`);
        await delay(config.RETRY_DELAY);
      }
      if (this.isStopping) return;

      if (this.userData) {
        if (!Number.isFinite(this.lastKnownBalance)) {
          this.lastKnownBalance = Number(this.userData?.balance ?? 0);
        }
        logger.success(`[${this.getDisplayName()}] User Info Retrieved\n`);
        logger.loading(`Username        : ${this.userData?.username}`);
        logger.loading(`Balance         : ${(this.userData?.balance ?? 0).toFixed(6)}`);
        logger.loading(`Referral Code   : ${this.userData?.referralCode}`);
        logger.loading(`Referral Count  : ${this.userData?.referralCount}`);
        logger.loading(`Referral Earned : ${(this.userData?.totalReferralEarned ?? 0).toFixed(6)}`);
        logger.loading(`Mining Streak   : ${this.userData?.miningStreakDays}`);
        logger.loading(`Epochs Joined   : ${this.userData?.totalEpochsParticipated}\n`);
      }

      await delay(1000);

      const status = await this.getMiningStatus();
      if (status) {
        logger.info(`[${this.getDisplayName()}] Current mining speed: ${status.miningSpeed} | Multiplier: ${status.multiplier}x`);
      }

      await delay(1000);

      let connectSuccess = false;
      let connectReason = null;
      while (!connectSuccess && !this.isStopping) {
        const connectResult = await this.connectMining();
        connectSuccess = connectResult.success;
        connectReason = connectResult.reason || null;
        if (connectSuccess) break;
        if (!connectResult.retryable) {
          if (connectReason === 'DEVICE_MISMATCH' && DEVICE_MISMATCH_DISABLE) {
            logger.error(`[${this.getDisplayName()}] Device mismatch detected. Auto-retry disabled for this account.`);
            this.isMining = false;
            this.isConnected = false;
            this.cooldownUntil = null;
            this.setState(MINER_STATES.FATAL, connectReason);
            return;
          }
          logger.error(
            `[${this.getDisplayName()}] Fatal mining connect error (${connectReason}). Miner enters cooldown.`
          );
          this.isMining = false;
          this.isConnected = false;
          this.cooldownUntil = Date.now() + config.FATAL_COOLDOWN_MS;
          this.setState(MINER_STATES.FATAL, connectReason || 'fatal-connect');
          return;
        }
        logger.error(`[${this.getDisplayName()}] Failed to connect mining. Retrying in ${config.RETRY_DELAY / 1000}s...`);
        await delay(config.RETRY_DELAY);
      }
      if (this.isStopping) return;

      await delay(1000);

      this.startHeartbeat();
      this.connectWebSocket();
      this.setState(MINER_STATES.MINING);

      stats.initAccount(this.accountIndex, this.getDisplayName());
      logger.success(`[${this.getDisplayName()}] Mining started successfully!`);
    } finally {
      this.isStarting = false;
    }
  }

  async stopMining() {
    logger.loading(`[${this.getDisplayName()}] Stopping mining...`);
    this.isStopping = true;

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    
    this.stopHeartbeat();
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    await this.disconnectMining(true);
    this.setState(MINER_STATES.STOPPED);
    
    logger.info(`[${this.getDisplayName()}] Mining stopped`);
  }
}

async function main() {
  logger.banner();

  const tokens = [];
  const proxies = [];
  const tokenSlots = [];
  const useProxies = process.env.USE_PROXIES !== 'false';
  const loadedIndices = [];
  const tokenEntries = Object.keys(process.env)
    .map((key) => {
      const match = key.match(/^TOKEN_(\d+)$/);
      if (!match) return null;
      return { key, index: Number(match[1]) };
    })
    .filter(Boolean)
    .sort((a, b) => a.index - b.index);

  for (const { key, index } of tokenEntries) {
    let token = (process.env[key] || '').trim();
    if (token && !token.startsWith('#')) {
      if (token.startsWith('connect.sid=')) {
        token = token.replace('connect.sid=', '');
      }
      tokens.push(token);
      tokenSlots.push(index);
      loadedIndices.push(index);
      const proxy = useProxies ? (process.env[`PROXY_${index}`] || '') : '';
      proxies.push(proxy);
    }
  }

  if (tokens.length === 0) {
    logger.error('No tokens found in .env file!');
    logger.info('Use TOKEN_1=..., TOKEN_2=..., etc. (no spaces around =). Check that .env is in the same folder as the script.');
    process.exit(1);
  }

  if (loadedIndices.length > 0) {
    const used = new Set(loadedIndices);
    const maxIndex = Math.max(...loadedIndices);
    const missing = [];
    for (let i = 1; i <= maxIndex; i++) {
      if (!used.has(i)) missing.push(i);
    }
    if (missing.length > 0) {
      logger.warn(`Token slots loaded: ${loadedIndices.join(', ')}. Missing slots: ${missing.join(', ')}.`);
    }
  }
  const duplicateCount = tokens.length - new Set(tokens).size;
  if (duplicateCount > 0) {
    logger.warn(`${duplicateCount} duplicate token(s) detected — same session in multiple slots may cause "already connected" errors.`);
  }
  logger.success(`Found ${tokens.length} account(s) to mine`);
  const proxyCount = proxies.filter((p) => p && p.trim()).length;
  if (proxyCount > 0) {
    logger.info(`${proxyCount} account(s) will use proxy`);
  }

  let miners = tokens.map((token, index) => new DeltaHashMiner(token, index + 1, proxies[index], tokenSlots[index]));

  logger.loading('Validating tokens...');
  const validationResults = await Promise.all(
    miners.map(async (miner) => ({ miner, result: await miner.validateToken() }))
  );
  const validMiners = validationResults.filter((r) => r.result.valid).map((r) => r.miner);
  const invalidMiners = validationResults.filter((r) => !r.result.valid).map((r) => r.miner);

  const reasonMessages = {
    token_expired: 'token expired or invalid',
    connection_error: 'connection failed (check network/proxy)',
    proxy_error: 'proxy error',
    no_user_data: 'invalid response',
    unknown: 'validation failed'
  };

  validationResults.forEach(({ miner, result }) => {
    const valid = result.valid;
    const status = valid ? 'OK' : 'INVALID';
    const username = valid ? miner.userData?.username || '?' : '?';
    const proxyInfo = miner.proxy ? ' [proxy]' : '';
    if (valid) {
      logger.success(`[${miner.getDisplayName()}] ${username} - ${status}${proxyInfo}`);
    } else {
      const reason = reasonMessages[result.reason] || result.reason;
      logger.error(`[${miner.getDisplayName()}] ${status} - ${reason}`);
    }
  });

  let skipInvalidTokens = config.SKIP_INVALID_TOKENS;
  if (invalidMiners.length > 0 && !skipInvalidTokens) {
    logger.error(`${invalidMiners.length} invalid token(s). Set SKIP_INVALID_TOKENS=true to skip them, or update tokens.`);
    process.exit(1);
  }

  if (validMiners.length === 0) {
    logger.error('No valid tokens. Please update your .env with valid session tokens.');
    process.exit(1);
  }

  miners = validMiners;
  if (invalidMiners.length > 0) {
    logger.warn(`Skipping ${invalidMiners.length} invalid account(s). Starting with ${miners.length} valid.`);
  }

  // Start all miners in parallel (each retries on its own); stagger by START_DELAY so we don't hammer the API
  const total = miners.length;
  let launched = 0;
  for (const miner of miners) {
    launched++;
    const name = miner.getDisplayName();
    logger.info(`Launching miner ${launched}/${total}: ${name}...`);
    miner.startMining().catch((err) => {
      logger.error(`[${name}] Failed to start: ${err.message}`);
    });
    await delay(config.START_DELAY);
  }

  logger.success(`All ${total} miner(s) launched. Press Ctrl+C to stop.`);

  telegram.notifyStart(miners);

  let isPaused = false;
  let commandListener = null;
  let telegramInterval = null;
  let dailyInterval = null;
  let supervisorInterval = null;
  let runtimeStoreInterval = null;
  let telegramIntervalMs = config.TELEGRAM_INTERVAL;
  let lastDailyDate = new Date().toDateString();

  const getRuntimeText = () => {
    const all = stats.getAllStats();
    if (all.length === 0) return '0s';
    const firstStart = Math.min(...all.map((s) => s.startTime));
    const runtimeMs = Date.now() - firstStart;
    const sec = Math.floor(runtimeMs / 1000) % 60;
    const min = Math.floor(runtimeMs / 60000) % 60;
    const hr = Math.floor(runtimeMs / 3600000);
    return `${hr}h ${min}m ${sec}s`;
  };

  const startStatusInterval = () => {
    if (telegramInterval) clearInterval(telegramInterval);
    telegramInterval = setInterval(() => telegram.notifyStatus(), telegramIntervalMs);
  };

  const startSupervisor = () => {
    if (supervisorInterval) clearInterval(supervisorInterval);
    supervisorInterval = setInterval(() => {
      if (isPaused) return;
      const now = Date.now();
      for (const miner of miners) {
        if (miner.fatalErrorCode === 'AUTH') {
          continue;
        }
        if (DEVICE_MISMATCH_DISABLE && miner.fatalErrorCode === 'DEVICE_MISMATCH') {
          continue;
        }
        if (miner.state === MINER_STATES.FATAL && miner.cooldownUntil && now < miner.cooldownUntil) {
          continue;
        }
        if (miner.state === MINER_STATES.FATAL && (!miner.cooldownUntil || now >= miner.cooldownUntil)) {
          miner.fatalErrorCode = null;
          miner.cooldownUntil = null;
          miner.setState(MINER_STATES.COOLDOWN, 'retry after cooldown');
          miner.startMining().catch((err) => {
            logger.error(`[${miner.getDisplayName()}] Supervisor restart failed: ${err.message}`);
          });
        }
      }
    }, config.SUPERVISOR_INTERVAL);
  };

  const startRuntimeStore = () => {
    if (runtimeStoreInterval) clearInterval(runtimeStoreInterval);
    runtimeStoreInterval = setInterval(() => {
      runtimeStore.persist(miners);
    }, config.RUNTIME_STORE_INTERVAL);
  };

  if (config.TELEGRAM_BOT_TOKEN) {
    commandListener = telegram.startCommandListener({
      restart: async () => {
        exec(`pm2 restart ${config.PM2_APP_NAME}`, (err) => {
          if (err) {
            telegram.sendMessage('فشل إعادة التشغيل. Restart failed. Run with PM2: pm2 start ecosystem.config.cjs');
          }
        });
      },
      getStatus: async () => {
        const all = stats.getAllStats();
        const miningCount = miners.filter((m) => m.isMining).length;
        const wsCount = miners.filter((m) => m.ws && m.ws.readyState === WebSocket.OPEN).length;
        const proxyCountLive = miners.filter((m) => m.proxy).length;
        const zeroEarnActive = miners.filter((m) => m.zeroEarnStreak > 0).length;
        const fatalCount = miners.filter((m) => Boolean(m.fatalErrorCode)).length;
        const recycleTotal = miners.reduce((sum, m) => sum + (m.recycleCount || 0), 0);
        const coolingDown = miners.filter((m) => m.state === MINER_STATES.COOLDOWN || (m.cooldownUntil && Date.now() < m.cooldownUntil)).length;
        const totalEarned = stats.getTotalEarned().toFixed(6);
        const runtime = getRuntimeText();
        const heartbeats = all.reduce((sum, s) => sum + s.heartbeatsCount, 0);
        return [
          'Status',
          `Accounts: ${miners.length}`,
          `Mining: ${miningCount}`,
          `WS connected: ${wsCount}`,
          `Proxies: ${proxyCountLive}`,
          `Zero-earn streak active: ${zeroEarnActive}`,
          `Fatal accounts: ${fatalCount}`,
          `Cooling down: ${coolingDown}`,
          `Recycle count: ${recycleTotal}`,
          `Total earned: ${totalEarned} DTH`,
          `Heartbeats: ${heartbeats}`,
          `Uptime: ${runtime}`,
          `Paused: ${isPaused ? 'yes' : 'no'}`
        ].join('\n');
      },
      getAccounts: async () => {
        const lines = miners.map((m, i) => {
          const ws = m.ws && m.ws.readyState === WebSocket.OPEN ? 'OPEN' : 'DOWN';
          const mining = m.isMining ? 'MINING' : 'IDLE';
          const proxy = m.proxy ? 'proxy' : 'direct';
          const fatal = m.fatalErrorCode || '-';
          const state = m.state || MINER_STATES.INIT;
          const cooldown = (m.cooldownUntil && Date.now() < m.cooldownUntil)
            ? `CD:${Math.ceil((m.cooldownUntil - Date.now()) / 1000)}s`
            : 'CD:-';
          const noBalMin = Math.floor((Date.now() - (m.lastBalanceIncreaseAt || Date.now())) / 60000);
          return `${i + 1}. ${m.getDisplayName()} | ${m.getTokenKey()} | ${state} | ${mining} | WS:${ws} | ${proxy} | ZE:${m.zeroEarnStreak} | RC:${m.recycleCount} | F:${fatal} | NB:${noBalMin}m | ${cooldown}`;
        });
        return ['Accounts', ...lines].join('\n');
      },
      getProfit: async () => {
        const all = stats.getAllStats();
        const totalEarned = stats.getTotalEarned();
        const periodTotal = all.reduce((sum, s) => sum + (s.periodEarned || 0), 0);
        const dailyTotal = all.reduce((sum, s) => sum + (s.dailyEarned || 0), 0);
        return [
          'الأرباح | Profit',
          `الإجمالي: ${totalEarned.toFixed(6)} DTH | Total: ${totalEarned.toFixed(6)} DTH`,
          `الفترة الحالية: ${periodTotal.toFixed(6)} DTH | Current period: ${periodTotal.toFixed(6)} DTH`,
          `اليوم: ${dailyTotal.toFixed(6)} DTH | Today: ${dailyTotal.toFixed(6)} DTH`
        ].join('\n');
      },
      pause: async () => {
        if (isPaused) return 'الإيقاف المؤقت مفعل بالفعل. Already paused.';
        isPaused = true;
        for (const miner of miners) {
          await miner.stopMining();
        }
        return 'تم إيقاف التعدين مؤقتًا. Mining paused for all accounts.';
      },
      resume: async () => {
        if (!isPaused) return 'التعدين يعمل بالفعل. Mining is already active.';
        isPaused = false;
        for (const miner of miners) {
          miner.startMining().catch((err) => {
            logger.error(`[${miner.getDisplayName()}] Resume failed: ${err.message}`);
          });
          await delay(config.START_DELAY);
        }
        return 'تم استئناف التعدين. Mining resumed for all accounts.';
      },
      reconnect: async (accountIndex) => {
        const reconnectMiner = async (miner) => {
          await miner.stopMining();
          await delay(1000);
          miner.startMining().catch((err) => {
            logger.error(`[${miner.getDisplayName()}] Reconnect failed: ${err.message}`);
          });
        };

        if (accountIndex && Number.isFinite(accountIndex)) {
          const miner = miners[accountIndex - 1];
          if (!miner) return `الحساب ${accountIndex} غير موجود. Account ${accountIndex} not found.`;
          await reconnectMiner(miner);
          return `تمت إعادة الاتصال للحساب ${accountIndex}. Reconnected account ${accountIndex}.`;
        }

        for (const miner of miners) {
          await reconnectMiner(miner);
          await delay(500);
        }
        return 'تمت إعادة الاتصال لكل الحسابات. Reconnected all accounts.';
      },
      setSkipInvalid: async (value) => {
        skipInvalidTokens = Boolean(value);
        return `تخطي غير الصالح: ${skipInvalidTokens ? 'مفعل' : 'معطل'} | Skip invalid: ${skipInvalidTokens ? 'ON' : 'OFF'} (next validation run)`;
      },
      setIntervalSeconds: async (seconds) => {
        telegramIntervalMs = Math.max(30000, Number(seconds) * 1000);
        startStatusInterval();
        return `تم ضبط الفاصل إلى ${telegramIntervalMs / 1000} ثانية | Interval set to ${telegramIntervalMs / 1000}s`;
      },
      getHealth: async () => {
        const miningCount = miners.filter((m) => m.isMining).length;
        const wsCount = miners.filter((m) => m.ws && m.ws.readyState === WebSocket.OPEN).length;
        const reconnecting = miners.filter((m) => m.reconnectAttempts > 0).length;
        const zeroEarnActive = miners.filter((m) => m.zeroEarnStreak > 0).length;
        const fatalCount = miners.filter((m) => Boolean(m.fatalErrorCode)).length;
        const coolingDown = miners.filter((m) => m.state === MINER_STATES.COOLDOWN || (m.cooldownUntil && Date.now() < m.cooldownUntil)).length;
        const recycleTotal = miners.reduce((sum, m) => sum + (m.recycleCount || 0), 0);
        return [
          'Health',
          `Mining: ${miningCount}/${miners.length}`,
          `WebSocket: ${wsCount}/${miners.length} OPEN`,
          `Reconnecting: ${reconnecting}`,
          `Zero-earn streak active: ${zeroEarnActive}`,
          `Fatal accounts: ${fatalCount}`,
          `Cooling down: ${coolingDown}`,
          `Recycle count: ${recycleTotal}`,
          `Paused: ${isPaused ? 'YES' : 'NO'}`
        ].join('\n');
      },
      getErrors: async () => {
        const recent = logger.getRecentErrors ? logger.getRecentErrors(8) : [];
        if (recent.length === 0) return 'لا توجد أخطاء مسجلة. No recent errors.';
        const lines = recent.map((e, i) => `${i + 1}. [${e.timestamp}] ${e.message}`);
        return ['آخر الأخطاء | Recent Errors', ...lines].join('\n');
      }
    });

    startStatusInterval();
    dailyInterval = setInterval(() => {
      const today = new Date().toDateString();
      if (today !== lastDailyDate) {
        telegram.notifyDailySummary();
        stats.resetDailyStats();
        lastDailyDate = today;
      }
    }, 60000);
  }

  startSupervisor();
  startRuntimeStore();
  runtimeStore.persist(miners);

  process.on('SIGINT', async () => {
    console.log('\n');
    logger.warn('Shutting down...');
    if (commandListener) commandListener.stop();
    if (telegramInterval) clearInterval(telegramInterval);
    if (dailyInterval) clearInterval(dailyInterval);
    if (supervisorInterval) clearInterval(supervisorInterval);
    if (runtimeStoreInterval) clearInterval(runtimeStoreInterval);
    telegram.notifyShutdown();
    stats.printSummary(logger, colors);
    runtimeStore.persist(miners);
    for (const miner of miners) {
      await miner.stopMining();
    }
    logger.info('All miners stopped. Goodbye!');
    process.exit(0);
  });
}

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.stack || reason.message : String(reason);
  logger.error(`Unhandled rejection: ${message}`);
});

process.on('uncaughtException', (error) => {
  logger.error(`Uncaught exception: ${error.stack || error.message}`);
  process.exit(1);
});

main().catch((error) => {
  logger.error(`Fatal error: ${error.message}`);
  process.exit(1);
});








