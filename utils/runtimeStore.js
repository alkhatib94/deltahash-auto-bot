const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'data', 'runtime_metrics.json');

function ensureDir() {
  const dir = path.dirname(STORE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function snapshotMiners(miners) {
  const accounts = {};
  for (const miner of miners) {
    accounts[String(miner.accountIndex)] = {
      accountIndex: miner.accountIndex,
      displayName: miner.getDisplayName(),
      state: miner.state || 'UNKNOWN',
      isMining: Boolean(miner.isMining),
      wsConnected: Boolean(miner.ws && miner.ws.readyState === 1),
      zeroEarnStreak: miner.zeroEarnStreak || 0,
      recycleCount: miner.recycleCount || 0,
      fatalErrorCode: miner.fatalErrorCode || null,
      lastConnectReason: miner.lastConnectReason || null,
      reconnectAttempts: miner.reconnectAttempts || 0,
      cooldownUntil: miner.cooldownUntil || null,
      updatedAt: new Date().toISOString()
    };
  }

  return {
    updatedAt: new Date().toISOString(),
    accounts
  };
}

function persist(miners) {
  try {
    ensureDir();
    const payload = snapshotMiners(miners);
    fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2));
  } catch (_) {
    // Do not crash miner on telemetry write failures.
  }
}

module.exports = {
  persist
};
