const fs = require('fs');
const path = require('path');
const axios = require('axios');
const config = require('../config');
const stats = require('./stats');
const { formatDuration } = require('./format');

const TELEGRAM_API = 'https://api.telegram.org/bot';
const CHATS_FILE = path.join(__dirname, '..', 'data', 'telegram_chats.json');
const ADMINS_FILE = path.join(__dirname, '..', 'data', 'telegram_admins.json');

const AR = {
  start: '\u0627\u0628\u062f\u0623',
  help: '\u0645\u0633\u0627\u0639\u062f\u0629',
  restartA: '\u0627\u0639\u0627\u062f\u0629_\u062a\u0634\u063a\u064a\u0644',
  restartB: '\u0625\u0639\u0627\u062f\u0629_\u062a\u0634\u063a\u064a\u0644',
  status: '\u0627\u0644\u062d\u0627\u0644\u0629',
  accounts: '\u0627\u0644\u062d\u0633\u0627\u0628\u0627\u062a',
  profitA: '\u0627\u0644\u0627\u0631\u0628\u0627\u062d',
  profitB: '\u0627\u0644\u0623\u0631\u0628\u0627\u062d',
  errorsA: '\u0627\u0644\u0627\u062e\u0637\u0627\u0621',
  errorsB: '\u0627\u0644\u0623\u062e\u0637\u0627\u0621',
  pauseA: '\u0627\u064a\u0642\u0627\u0641',
  pauseB: '\u0625\u064a\u0642\u0627\u0641',
  resume: '\u0627\u0633\u062a\u0626\u0646\u0627\u0641',
  reconnectA: '\u0627\u0639\u0627\u062f\u0629_\u0627\u062a\u0635\u0627\u0644',
  reconnectB: '\u0625\u0639\u0627\u062f\u0629_\u0627\u062a\u0635\u0627\u0644',
  skipInvalid: '\u062a\u062e\u0637\u064a_\u063a\u064a\u0631_\u0627\u0644\u0635\u0627\u0644\u062d',
  set: '\u0636\u0628\u0637',
  healthA: '\u0641\u062d\u0635',
  healthB: '\u0627\u0644\u0635\u062d\u0629',
  auth: '\u0635\u0644\u0627\u062d\u064a\u0629',
  unauthA: '\u0627\u0644\u063a\u0627\u0621_\u0635\u0644\u0627\u062d\u064a\u0629',
  unauthB: '\u0625\u0644\u063a\u0627\u0621_\u0635\u0644\u0627\u062d\u064a\u0629',
  on: '\u062a\u0634\u063a\u064a\u0644',
  offA: '\u0627\u064a\u0642\u0627\u0641',
  offB: '\u0625\u064a\u0642\u0627\u0641',
  yes: '\u0646\u0639\u0645',
  no: '\u0644\u0627',
  interval: '\u0627\u0644\u0641\u0627\u0635\u0644'
};

const COMMAND_ALIASES = {
  start: ['/start', `/${AR.start}`],
  help: ['/help', `/${AR.help}`],
  restart: ['/restart', `/${AR.restartA}`, `/${AR.restartB}`],
  status: ['/status', `/${AR.status}`],
  accounts: ['/accounts', `/${AR.accounts}`],
  profit: ['/profit', `/${AR.profitA}`, `/${AR.profitB}`],
  errors: ['/errors', `/${AR.errorsA}`, `/${AR.errorsB}`],
  pause: ['/pause', `/${AR.pauseA}`, `/${AR.pauseB}`],
  resume: ['/resume', `/${AR.resume}`],
  reconnect: ['/reconnect', `/${AR.reconnectA}`, `/${AR.reconnectB}`],
  skipinvalid: ['/skipinvalid', `/${AR.skipInvalid}`],
  set: ['/set', `/${AR.set}`],
  health: ['/health', `/${AR.healthA}`, `/${AR.healthB}`],
  auth: ['/auth', `/${AR.auth}`],
  unauth: ['/unauth', `/${AR.unauthA}`, `/${AR.unauthB}`]
};

const ADMIN_ONLY = new Set(['restart', 'pause', 'resume', 'reconnect', 'skipinvalid', 'set', 'auth', 'unauth']);

let subscribers = new Set();
let admins = new Set();
let pollOffset = 0;
const invalidChatIds = new Set();

function parseChatIds(raw) {
  return String(raw || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function getControlKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: 'Status | \u0627\u0644\u062d\u0627\u0644\u0629', callback_data: 'cmd:status' },
        { text: 'Accounts | \u0627\u0644\u062d\u0633\u0627\u0628\u0627\u062a', callback_data: 'cmd:accounts' }
      ],
      [
        { text: 'Profit | \u0627\u0644\u0623\u0631\u0628\u0627\u062d', callback_data: 'cmd:profit' },
        { text: 'Health | \u0627\u0644\u0635\u062d\u0629', callback_data: 'cmd:health' }
      ],
      [
        { text: 'Errors | \u0627\u0644\u0623\u062e\u0637\u0627\u0621', callback_data: 'cmd:errors' },
        { text: 'Help | \u0645\u0633\u0627\u0639\u062f\u0629', callback_data: 'cmd:help' }
      ],
      [
        { text: 'Pause | \u0625\u064a\u0642\u0627\u0641', callback_data: 'cmd:pause' },
        { text: 'Resume | \u0627\u0633\u062a\u0626\u0646\u0627\u0641', callback_data: 'cmd:resume' }
      ],
      [
        { text: 'Reconnect | \u0625\u0639\u0627\u062f\u0629 \u0627\u062a\u0635\u0627\u0644', callback_data: 'cmd:reconnect' },
        { text: 'Restart | \u0625\u0639\u0627\u062f\u0629 \u062a\u0634\u063a\u064a\u0644', callback_data: 'cmd:restart' }
      ],
      [
        { text: 'SkipInvalid ON', callback_data: 'cmd:skipinvalid:on' },
        { text: 'SkipInvalid OFF', callback_data: 'cmd:skipinvalid:off' }
      ],
      [
        { text: 'Interval 60s', callback_data: 'cmd:setinterval:60' },
        { text: 'Interval 300s', callback_data: 'cmd:setinterval:300' }
      ]
    ]
  };
}

function parseJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function saveJsonFile(filePath, data) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (e) {
    if (config.TELEGRAM_DEBUG) console.warn('[Telegram] save file failed:', e.message);
  }
}

function loadSubscribers() {
  const data = parseJsonFile(CHATS_FILE, { chatIds: [] });
  subscribers = new Set(Array.isArray(data) ? data : data.chatIds || []);
  for (const chatId of parseChatIds(config.TELEGRAM_CHAT_ID)) {
    subscribers.add(chatId);
  }
}

function saveSubscribers() {
  saveJsonFile(CHATS_FILE, { chatIds: [...subscribers] });
}

function loadAdmins() {
  const data = parseJsonFile(ADMINS_FILE, { adminIds: [] });
  admins = new Set(Array.isArray(data) ? data : data.adminIds || []);
  for (const chatId of parseChatIds(config.TELEGRAM_CHAT_ID)) {
    admins.add(chatId);
  }
}

function saveAdmins() {
  saveJsonFile(ADMINS_FILE, { adminIds: [...admins] });
}

loadSubscribers();
loadAdmins();

async function sendToChat(chatId, text, options = {}) {
  const token = config.TELEGRAM_BOT_TOKEN;
  const id = String(chatId || '').trim();
  if (!token || !id || invalidChatIds.has(id)) return;
  try {
    const payload = { chat_id: id, text, ...options };
    await axios.post(`${TELEGRAM_API}${token}/sendMessage`, payload);
  } catch (e) {
    const description = String(e.response?.data?.description || e.message || '').toLowerCase();
    if (description.includes('chat not found') || description.includes('bot was blocked by the user')) {
      invalidChatIds.add(id);
      if (subscribers.delete(id)) saveSubscribers();
      if (admins.delete(id)) saveAdmins();
      if (config.TELEGRAM_DEBUG) {
        console.warn(`[Telegram] chat disabled: ${id} (${description})`);
      }
    }
    if (config.TELEGRAM_DEBUG) {
      console.warn('[Telegram] sendMessage failed:', e.response?.data || e.message);
    }
  }
}

async function answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
  const token = config.TELEGRAM_BOT_TOKEN;
  if (!token || !callbackQueryId) return;
  try {
    await axios.post(`${TELEGRAM_API}${token}/answerCallbackQuery`, {
      callback_query_id: callbackQueryId,
      text,
      show_alert: showAlert
    });
  } catch (e) {
    if (config.TELEGRAM_DEBUG) {
      console.warn('[Telegram] answerCallbackQuery failed:', e.response?.data || e.message);
    }
  }
}

async function sendMessage(text, options = {}) {
  if (subscribers.size > 0) {
    for (const chatId of subscribers) await sendToChat(chatId, text, options);
  } else if (config.TELEGRAM_CHAT_ID) {
    for (const chatId of parseChatIds(config.TELEGRAM_CHAT_ID)) {
      await sendToChat(chatId, text, options);
    }
  }
}

function detectCommand(token) {
  for (const [name, aliases] of Object.entries(COMMAND_ALIASES)) {
    if (aliases.includes(token)) return name;
  }
  return null;
}

function isAdmin(chatId) {
  if (!chatId) return false;
  if (admins.size === 0) return true;
  return admins.has(String(chatId));
}

function normalizeOnOff(value) {
  const v = (value || '').toLowerCase();
  if (['on', 'true', '1', AR.on, AR.yes].includes(v)) return true;
  if (['off', 'false', '0', AR.offA, AR.offB, AR.no].includes(v)) return false;
  return null;
}

function getHelpText() {
  return [
    'DeltaHash Commands | \u0623\u0648\u0627\u0645\u0631 \u062f\u0644\u062a\u0627\u0647\u0627\u0634',
    '',
    '/start | /\u0627\u0628\u062f\u0623',
    '/help | /\u0645\u0633\u0627\u0639\u062f\u0629',
    '/status | /\u0627\u0644\u062d\u0627\u0644\u0629',
    '/accounts | /\u0627\u0644\u062d\u0633\u0627\u0628\u0627\u062a',
    '/profit | /\u0627\u0644\u0623\u0631\u0628\u0627\u062d',
    '/health | /\u0627\u0644\u0635\u062d\u0629',
    '/errors | /\u0627\u0644\u0623\u062e\u0637\u0627\u0621',
    '/restart | /\u0625\u0639\u0627\u062f\u0629_\u062a\u0634\u063a\u064a\u0644 (admin)',
    '/pause | /\u0625\u064a\u0642\u0627\u0641 (admin)',
    '/resume | /\u0627\u0633\u062a\u0626\u0646\u0627\u0641 (admin)',
    '/reconnect [n] | /\u0625\u0639\u0627\u062f\u0629_\u0627\u062a\u0635\u0627\u0644 [n] (admin)',
    '/skipinvalid on|off | /\u062a\u062e\u0637\u064a_\u063a\u064a\u0631_\u0627\u0644\u0635\u0627\u0644\u062d \u062a\u0634\u063a\u064a\u0644|\u0625\u064a\u0642\u0627\u0641 (admin)',
    '/set interval <sec> | /\u0636\u0628\u0637 \u0627\u0644\u0641\u0627\u0635\u0644 <\u062b\u0627\u0646\u064a\u0629> (admin)',
    '/auth <chat_id> | /\u0635\u0644\u0627\u062d\u064a\u0629 <chat_id> (admin)',
    '/unauth <chat_id> | /\u0625\u0644\u063a\u0627\u0621_\u0635\u0644\u0627\u062d\u064a\u0629 <chat_id> (admin)',
    '',
    'Use buttons below | \u0627\u0633\u062a\u062e\u062f\u0645 \u0627\u0644\u0623\u0632\u0631\u0627\u0631 \u0628\u0627\u0644\u0623\u0633\u0641\u0644'
  ].join('\n');
}

function notifyError(message) {
  const text = `DeltaHash Alert\n${message}`;
  sendMessage(text);
}

function notifyStart(miners) {
  const count = miners.length;
  const lines = miners.map((m, i) => `${i + 1}. ${m.userData?.username || '?'}`).join('\n');
  const text = `DeltaHash Mining Started\n${count} accounts active:\n\n${lines}`;
  sendMessage(text, { reply_markup: getControlKeyboard() });
}

function notifyStatus() {
  const all = stats.getAllStats();
  if (all.length === 0) return;
  const totalEarned = stats.getTotalEarned();
  const firstStart = Math.min(...all.map((s) => s.startTime));
  const runtime = formatDuration(Date.now() - firstStart);
  const heartbeats = all.reduce((sum, s) => sum + s.heartbeatsCount, 0);
  const text = `DeltaHash Status\nTotal earned: ${totalEarned.toFixed(6)} $DTH\nRuntime: ${runtime}\nHeartbeats: ${heartbeats}`;
  sendMessage(text);
}

function notifyShutdown() {
  const all = stats.getAllStats();
  if (all.length === 0) {
    sendMessage('DeltaHash Stopped\nNo mining data.');
    return;
  }
  const totalEarned = stats.getTotalEarned();
  const firstStart = Math.min(...all.map((s) => s.startTime));
  const runtime = formatDuration(Date.now() - firstStart);
  const text = `DeltaHash Stopped\nTotal earned: ${totalEarned.toFixed(6)} $DTH\nRuntime: ${runtime}`;
  sendMessage(text);
}

function notifyEpochSummary(epochNumber = null) {
  const all = stats.getAllStats();
  if (all.length === 0) return;
  const periodTotal = all.reduce((sum, s) => sum + (s.periodEarned || 0), 0);
  if (periodTotal <= 0 && !config.TELEGRAM_EPOCH_SEND_ZERO) return;
  const lines = all.map((s, i) => {
    const earned = (s.periodEarned || 0).toFixed(6);
    return `${i + 1}. ${s.displayName || `Account ${s.accountIndex}`}: ${earned} $DTH`;
  }).join('\n');
  const header = Number.isFinite(epochNumber) ? `Epoch Summary (Epoch ${epochNumber})` : 'Epoch Summary';
  const text = `${header}\n-----------------\n${lines}\n-----------------\nTotal: ${periodTotal.toFixed(6)} $DTH`;
  sendMessage(text);
}

function notifyDailySummary() {
  const all = stats.getAllStats();
  if (all.length === 0) return;
  const dailyTotal = all.reduce((sum, s) => sum + (s.dailyEarned || 0), 0);
  const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const lines = all.map((s, i) => {
    const earned = (s.dailyEarned || 0).toFixed(6);
    return `${i + 1}. ${s.displayName || `Account ${s.accountIndex}`}: ${earned} $DTH`;
  }).join('\n');
  const text = `Daily Summary (${dateStr})\n=================\n${lines}\n=================\nTotal: ${dailyTotal.toFixed(6)} $DTH`;
  sendMessage(text);
}

async function executeCommand(chatId, command, args, handlers = {}) {
  if (command === 'start') {
    const cid = String(chatId);
    if (!subscribers.has(cid)) {
      subscribers.add(cid);
      saveSubscribers();
    }
    await sendToChat(chatId, 'Subscribed successfully. | \u062a\u0645 \u0627\u0644\u0627\u0634\u062a\u0631\u0627\u0643 \u0628\u0646\u062c\u0627\u062d.', {
      reply_markup: getControlKeyboard()
    });
    return;
  }

  if (command === 'help') {
    await sendToChat(chatId, getHelpText(), { reply_markup: getControlKeyboard() });
    return;
  }

  if (ADMIN_ONLY.has(command) && !isAdmin(chatId)) {
    await sendToChat(chatId, 'Unauthorized command. | \u063a\u064a\u0631 \u0645\u0635\u0631\u062d \u0628\u0647\u0630\u0627 \u0627\u0644\u0623\u0645\u0631.');
    return;
  }

  if (command === 'status') {
    const txt = await handlers.getStatus?.();
    await sendToChat(chatId, txt || 'No status data. | \u0644\u0627 \u062a\u0648\u062c\u062f \u0628\u064a\u0627\u0646\u0627\u062a \u062d\u0627\u0644\u0629.');
    return;
  }

  if (command === 'accounts') {
    const txt = await handlers.getAccounts?.();
    await sendToChat(chatId, txt || 'No accounts found. | \u0644\u0627 \u062a\u0648\u062c\u062f \u062d\u0633\u0627\u0628\u0627\u062a.');
    return;
  }

  if (command === 'profit') {
    const txt = await handlers.getProfit?.();
    await sendToChat(chatId, txt || 'No profit data. | \u0644\u0627 \u062a\u0648\u062c\u062f \u0628\u064a\u0627\u0646\u0627\u062a \u0623\u0631\u0628\u0627\u062d.');
    return;
  }

  if (command === 'health') {
    const txt = await handlers.getHealth?.();
    await sendToChat(chatId, txt || 'Health check unavailable. | \u0641\u062d\u0635 \u0627\u0644\u0635\u062d\u0629 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d.');
    return;
  }

  if (command === 'errors') {
    const txt = await handlers.getErrors?.();
    await sendToChat(chatId, txt || 'No errors logged. | \u0644\u0627 \u062a\u0648\u062c\u062f \u0623\u062e\u0637\u0627\u0621 \u0645\u0633\u062c\u0644\u0629.');
    return;
  }

  if (command === 'restart') {
    await sendToChat(chatId, 'Restarting... | \u062c\u0627\u0631\u064a \u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u062a\u0634\u063a\u064a\u0644...');
    await handlers.restart?.();
    return;
  }

  if (command === 'pause') {
    const txt = await handlers.pause?.();
    await sendToChat(chatId, txt || 'Paused. | \u062a\u0645 \u0627\u0644\u0625\u064a\u0642\u0627\u0641 \u0627\u0644\u0645\u0624\u0642\u062a.');
    return;
  }

  if (command === 'resume') {
    const txt = await handlers.resume?.();
    await sendToChat(chatId, txt || 'Resumed. | \u062a\u0645 \u0627\u0644\u0627\u0633\u062a\u0626\u0646\u0627\u0641.');
    return;
  }

  if (command === 'reconnect') {
    const accountIndex = Number(args[0]);
    const txt = Number.isFinite(accountIndex)
      ? await handlers.reconnect?.(accountIndex)
      : await handlers.reconnect?.();
    await sendToChat(chatId, txt || 'Reconnect requested. | \u062a\u0645 \u0637\u0644\u0628 \u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0627\u062a\u0635\u0627\u0644.');
    return;
  }

  if (command === 'skipinvalid') {
    const value = normalizeOnOff(args[0]);
    if (value === null) {
      await sendToChat(chatId, 'Use: /skipinvalid on|off | \u0627\u0633\u062a\u062e\u062f\u0645: /skipinvalid on|off');
      return;
    }
    const txt = await handlers.setSkipInvalid?.(value);
    await sendToChat(chatId, txt || `Skip invalid = ${value}`);
    return;
  }

  if (command === 'set') {
    const key = (args[0] || '').toLowerCase();
    const value = args[1];
    const isInterval = key === 'interval' || key === AR.interval;
    if (!isInterval) {
      await sendToChat(chatId, 'Only supported key: interval | \u0627\u0644\u0645\u062f\u0639\u0648\u0645 \u0641\u0642\u0637: interval');
      return;
    }
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 30) {
      await sendToChat(chatId, 'Value must be >= 30 seconds. | \u0627\u0644\u0642\u064a\u0645\u0629 \u064a\u062c\u0628 \u0623\u0646 \u062a\u0643\u0648\u0646 >= 30 \u062b\u0627\u0646\u064a\u0629.');
      return;
    }
    const txt = await handlers.setIntervalSeconds?.(seconds);
    await sendToChat(chatId, txt || `Interval updated to ${seconds}s`);
    return;
  }

  if (command === 'auth') {
    const target = String(args[0] || '').trim();
    if (!target) {
      await sendToChat(chatId, 'Use: /auth <chat_id>');
      return;
    }
    admins.add(target);
    saveAdmins();
    await sendToChat(chatId, `Admin added: ${target} | \u062a\u0645 \u0625\u0636\u0627\u0641\u0629 \u0627\u0644\u0635\u0644\u0627\u062d\u064a\u0629 \u0644\u0640 ${target}`);
    return;
  }

  if (command === 'unauth') {
    const target = String(args[0] || '').trim();
    if (!target) {
      await sendToChat(chatId, 'Use: /unauth <chat_id>');
      return;
    }
    admins.delete(target);
    saveAdmins();
    await sendToChat(chatId, `Admin removed: ${target} | \u062a\u0645 \u062d\u0630\u0641 \u0627\u0644\u0635\u0644\u0627\u062d\u064a\u0629 \u0645\u0646 ${target}`);
    return;
  }
}

function parseCallbackData(data) {
  const parts = String(data || '').split(':');
  if (parts[0] !== 'cmd') return null;
  const action = parts[1];
  if (!action) return null;

  if (action === 'setinterval') {
    return { command: 'set', args: ['interval', parts[2]] };
  }
  if (action === 'skipinvalid') {
    return { command: 'skipinvalid', args: [parts[2]] };
  }
  if (action === 'reconnect' && parts[2]) {
    return { command: 'reconnect', args: [parts[2]] };
  }
  return { command: action, args: [] };
}

async function handleTextCommand(message, handlers) {
  const chatId = message?.chat?.id;
  const textRaw = message?.text?.trim();
  if (!chatId || !textRaw) return;

  const parts = textRaw.split(/\s+/);
  const cmdToken = (parts[0] || '').toLowerCase();
  const args = parts.slice(1);
  const command = detectCommand(cmdToken);
  if (!command) return;

  await executeCommand(chatId, command, args, handlers);
}

async function handleButtonCommand(callbackQuery, handlers) {
  const callbackId = callbackQuery?.id;
  const chatId = callbackQuery?.message?.chat?.id;
  const parsed = parseCallbackData(callbackQuery?.data);

  if (!chatId || !parsed) {
    await answerCallbackQuery(callbackId);
    return;
  }

  await answerCallbackQuery(callbackId, 'OK');
  await executeCommand(chatId, parsed.command, parsed.args, handlers);
}

async function pollCommands(handlers = {}) {
  const token = config.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    const url = `${TELEGRAM_API}${token}/getUpdates?offset=${pollOffset}&timeout=30`;
    const res = await axios.get(url, { timeout: 35000 });
    const updates = res.data?.result || [];

    for (const update of updates) {
      pollOffset = update.update_id + 1;
      if (update.message?.text) {
        await handleTextCommand(update.message, handlers);
      } else if (update.callback_query) {
        await handleButtonCommand(update.callback_query, handlers);
      }
    }
  } catch (e) {
    if (config.TELEGRAM_DEBUG) {
      console.warn('[Telegram] poll error:', e.message);
    }
  }
}

function startCommandListener(handlers = {}) {
  if (typeof handlers === 'function') {
    handlers = { restart: handlers };
  }
  if (!config.TELEGRAM_BOT_TOKEN) return null;

  let running = true;

  const run = async () => {
    while (running) {
      await pollCommands(handlers);
    }
  };

  run().catch((e) => {
    if (config.TELEGRAM_DEBUG) {
      console.warn('[Telegram] listener crashed:', e.message);
    }
  });

  return {
    stop: () => {
      running = false;
    }
  };
}

module.exports = {
  sendMessage,
  notifyStart,
  notifyStatus,
  notifyShutdown,
  notifyEpochSummary,
  notifyDailySummary,
  notifyError,
  startCommandListener
};
