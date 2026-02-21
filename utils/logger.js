const fs = require('fs');
const path = require('path');

const colors = {
  reset: "\x1b[0m", cyan: "\x1b[36m", green: "\x1b[32m",
  yellow: "\x1b[33m", red: "\x1b[31m", white: "\x1b[37m",
  bold: "\x1b[1m", magenta: "\x1b[35m",
};

const LOG_DIR = path.join(__dirname, '..', 'logs');
let logStream = null;
const recentErrors = [];
const MAX_RECENT_ERRORS = 50;

function getLogFilePath() {
  const date = new Date().toISOString().slice(0, 10);
  return path.join(LOG_DIR, `mining_${date}.log`);
}

function ensureLogStream() {
  const filePath = getLogFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!logStream || logStream.path !== filePath) {
    if (logStream) {
      logStream.end();
    }
    logStream = fs.createWriteStream(filePath, { flags: 'a' });
    logStream.path = filePath;
  }
  return logStream;
}

function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;]*m/g, '');
}

function writeToFile(text) {
  try {
    const stream = ensureLogStream();
    const timestamp = new Date().toISOString();
    const plain = stripAnsi(text);
    stream.write(`[${timestamp}] ${plain}\n`);
  } catch (e) {
    // Silent fail - don't break app if log write fails
  }
}

const logger = {
  info: (msg) => {
    const text = `${colors.white}[i] ${msg}${colors.reset}`;
    console.log(text);
    writeToFile(text);
  },
  warn: (msg) => {
    const text = `${colors.yellow}[!] ${msg}${colors.reset}`;
    console.log(text);
    writeToFile(text);
  },
  error: (msg) => {
    const text = `${colors.red}[x] ${msg}${colors.reset}`;
    console.log(text);
    writeToFile(text);
    recentErrors.push({
      timestamp: new Date().toISOString(),
      message: stripAnsi(String(msg))
    });
    if (recentErrors.length > MAX_RECENT_ERRORS) {
      recentErrors.shift();
    }
  },
  success: (msg) => {
    const text = `${colors.green}[ok] ${msg}${colors.reset}`;
    console.log(text);
    writeToFile(text);
  },
  loading: (msg) => {
    const text = `${colors.cyan}[>] ${msg}${colors.reset}`;
    console.log(text);
    writeToFile(text);
  },
  banner: () => {
    const lines = [
      `${colors.cyan}${colors.bold}`,
      `--------------------------------------`,
      ` DeltaHash Auto Bot - Airdrop Insiders`,
      `--------------------------------------${colors.reset}`
    ];
    lines.forEach((line) => {
      console.log(line);
      writeToFile(line);
    });
  }
};

module.exports = logger;
module.exports.colors = colors;
module.exports.getRecentErrors = (limit = 10) => recentErrors.slice(-Math.max(1, limit));
