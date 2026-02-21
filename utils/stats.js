const { formatDuration } = require('./format');
const stats = new Map();

function initAccount(accountIndex, displayName) {
  const existing = stats.get(accountIndex);
  if (existing) {
    existing.displayName = displayName || existing.displayName;
    return existing;
  }

  stats.set(accountIndex, {
    displayName: displayName || `Account ${accountIndex}`,
    tokensEarned: 0,
    periodEarned: 0,
    dailyEarned: 0,
    heartbeatsCount: 0,
    startTime: Date.now()
  });

  return stats.get(accountIndex);
}

function recordHeartbeat(accountIndex, tokensEarned) {
  const s = stats.get(accountIndex);
  if (s) {
    s.tokensEarned += tokensEarned;
    s.periodEarned += tokensEarned;
    s.dailyEarned += tokensEarned;
    s.heartbeatsCount += 1;
  }
}

function resetPeriodStats() {
  for (const s of stats.values()) {
    s.periodEarned = 0;
  }
}

function resetDailyStats() {
  for (const s of stats.values()) {
    s.dailyEarned = 0;
  }
}

function getStats(accountIndex) {
  return stats.get(accountIndex);
}

function getAllStats() {
  return Array.from(stats.entries()).map(([accountIndex, s]) => ({
    accountIndex,
    ...s
  }));
}

function getTotalEarned() {
  let total = 0;
  for (const s of stats.values()) {
    total += s.tokensEarned;
  }
  return total;
}

function printSummary(logger, colors) {
  const all = getAllStats();
  if (all.length === 0) return;

  const totalEarned = getTotalEarned();
  const firstStart = Math.min(...all.map((s) => s.startTime));
  const runtime = Date.now() - firstStart;

  logger.info('---------- Mining Summary ----------');
  all.forEach((s) => {
    logger.info(
      `  ${s.displayName || `Account ${s.accountIndex}`}: ${colors.yellow}${s.tokensEarned.toFixed(6)}${colors.reset} $DTH | ` +
      `${s.heartbeatsCount} heartbeats`
    );
  });
  logger.info(`  Total earned: ${colors.green}${totalEarned.toFixed(6)}${colors.reset} $DTH`);
  logger.info(`  Runtime: ${formatDuration(runtime)}`);
  logger.info('-----------------------------------');
}

module.exports = {
  initAccount,
  recordHeartbeat,
  getStats,
  getAllStats,
  getTotalEarned,
  printSummary,
  resetPeriodStats,
  resetDailyStats
};
