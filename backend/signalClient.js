// StuntCock — signal-cli process manager and JSON-RPC interface
// Spawns signal-cli in daemon mode. Incoming messages are read from stdout
// (signal-cli --output json streams each envelope as a JSON line).
// Outgoing messages use the HTTP JSON-RPC endpoint.

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { spawn } = require('child_process');
const http = require('http');
const { createInterface } = require('readline');
const { getSetting } = require('./db');

const SIGNAL_CLI_PORT = parseInt(process.env.SIGNAL_CLI_PORT || '8080', 10);
const MAX_RESTARTS = 3;

let daemonProcess = null;
let daemonAccount = '';
let restartTimer = null;
let restartCount = 0;
let isRunning = false;
let onCrashCallback = null;
let onReadyCallback = null;
let onExitCallback = null;
let messageHandlers = [];

const E164 = /^\+[1-9]\d{1,14}$/;

function getSignalCliPath() {
  return process.env.SIGNAL_CLI_PATH || 'signal-cli';
}

function getPhoneNumber() {
  const phone = process.env.SIGNAL_PHONE_NUMBER || getSetting('phone_number') || '';
  if (phone && !E164.test(phone)) {
    console.error('[StuntCock] Ignoring phone number that is not in E.164 format');
    return '';
  }
  return phone;
}

// --- HTTP JSON-RPC (send only) ---

function rpcRequest(method, params = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: '2.0', method, params, id: Date.now() });
    const req = http.request({
      hostname: 'localhost',
      port: SIGNAL_CLI_PORT,
      path: '/api/v1/rpc',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (method === 'send') {
            const response = json.error?.data?.response ?? json.result;
            const failure = response?.results?.find(result => result.type !== 'SUCCESS');
            if (failure) {
              throw new Error(failure.type === 'UNREGISTERED_FAILURE' ? 'The recipient is not registered on Signal' : failure.type);
            }
          }
          if (json.error) reject(new Error(json.error.message || 'RPC error'));
          else resolve(json.result);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// --- Daemon lifecycle ---

function startDaemon(onReady, onCrash, onExit) {
  if (daemonProcess || restartTimer) return;
  onReadyCallback = onReady;
  onCrashCallback = onCrash;
  onExitCallback = onExit;
  spawnDaemon();
}

function spawnDaemon() {
  const cliPath = getSignalCliPath();
  const phone = getPhoneNumber();

  // --output json causes signal-cli to stream each received envelope as a
  // JSON line to stdout — we parse those directly instead of polling via RPC.
  const args = [
    '--output', 'json',
    'daemon',
    `--http`, `localhost:${SIGNAL_CLI_PORT}`,
  ];
  if (phone) args.unshift('-u', phone);

  console.log(`[StuntCock] Spawning signal-cli: ${cliPath} ${args.join(' ')}`);

  const child = spawn(cliPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  daemonProcess = child;
  daemonAccount = phone;

  // stdout: JSON envelope lines from signal-cli
  let stdoutBuf = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split('\n');
    stdoutBuf = lines.pop(); // keep incomplete line in buffer
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        handleEnvelope(parsed);
      } catch (_) {
        // not JSON (e.g. startup banner) — ignore
      }
    }
  });

  // stderr: startup logs
  createInterface({ input: child.stderr }).on('line', (line) => {
    if (!line) return;
    console.log('[signal-cli]', line);
    if (daemonProcess === child && !isRunning && line.includes('Started HTTP server')) {
      isRunning = true;
      restartCount = 0;
      onReadyCallback?.();
    }
  });

  child.on('error', (err) => {
    if (daemonProcess !== child) return;
    daemonProcess = null;
    daemonAccount = '';
    isRunning = false;
    if (err.code === 'ENOENT') {
      console.error(`[StuntCock] signal-cli binary not found at: ${cliPath}`);
      onCrashCallback?.('signal-cli binary not found. Check SIGNAL_CLI_PATH in your .env file.');
    } else {
      console.error('[StuntCock] signal-cli spawn error:', err.message);
    }
  });

  child.on('exit', (code) => {
    if (daemonProcess !== child) return;
    daemonProcess = null;
    daemonAccount = '';
    const wasRunning = isRunning;
    isRunning = false;
    if (wasRunning) onExitCallback?.();
    console.error(`[StuntCock] signal-cli exited with code ${code}`);
    if (restartCount < MAX_RESTARTS) {
      restartCount++;
      console.log(`[StuntCock] Restarting signal-cli (attempt ${restartCount}/${MAX_RESTARTS})...`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        spawnDaemon();
      }, 3000);
    } else {
      console.error('[StuntCock] signal-cli failed to restart after max attempts');
      onCrashCallback?.('signal-cli crashed and could not be restarted.');
    }
  });
}

function handleEnvelope(parsed) {
  const env = parsed?.envelope;
  if (!env) return;

  if (!env.dataMessage) return;               // skip receipts, sync, typing, etc.
  const body = env.dataMessage?.message || '';
  if (!body) return;                          // skip attachment-only messages

  const msg = {
    platform:   'signal',
    sender:     env.source || env.sourceNumber || '',
    senderName: env.sourceName || '',
    groupId:    env.dataMessage?.groupInfo?.groupId || null,
    body,
    timestamp:  env.timestamp || Date.now(),
  };

  console.log(`[StuntCock] message from ${msg.sender}: ${msg.body}`);

  for (const handler of messageHandlers) {
    handler(msg).catch(e => console.error('[StuntCock] message handler error', e));
  }
}

function stopDaemon() {
  clearTimeout(restartTimer);
  restartTimer = null;
  const child = daemonProcess;
  daemonProcess = null;
  daemonAccount = '';
  isRunning = false;
  child?.kill();
}

// --- Send ---

async function sendMessage(recipient, message, groupId) {
  const phone = getPhoneNumber();
  if (!phone) throw new Error('No phone number configured');
  const params = { account: phone };
  if (message) params.message = message;
  if (groupId) params.groupId = groupId;
  else params.recipient = [recipient];
  return rpcRequest('send', params);
}

async function sendAttachment(recipient, filePath, groupId) {
  const phone = getPhoneNumber();
  if (!phone) throw new Error('No phone number configured');
  const params = { account: phone, attachments: [filePath] };
  if (groupId) params.groupId = groupId;
  else params.recipient = [recipient];
  return rpcRequest('send', params);
}

// --- Registration ---

async function register(phoneNumber, captcha) {
  const params = { account: phoneNumber };
  if (captcha) params.captcha = captcha;
  return rpcRequest('register', params);
}

async function verifyCode(phoneNumber, code) {
  return rpcRequest('verify', { account: phoneNumber, verificationCode: code });
}

function isActiveAccount(phoneNumber) {
  return Boolean(daemonProcess) && isRunning && daemonAccount === phoneNumber;
}

function getStatus() {
  return { running: isRunning, restartCount, port: SIGNAL_CLI_PORT };
}

// onMessage: no handler needed — messages arrive via stdout stream
function onMessage(handler) {
  messageHandlers.push(handler);
}

module.exports = {
  startDaemon, stopDaemon, onMessage, sendMessage, sendAttachment,
  register, verifyCode, isActiveAccount, getStatus, rpcRequest,
};
