const express = require('express');
const http = require('http');
const https = require('https');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const chokidar = require('chokidar');
const pty = require('node-pty');
const { execSync } = require('child_process');

const app = express();
const PORT = 3000;

// Protect server from uncaught native module/utility process crashes (e.g. node-pty AttachConsole on Windows)
process.on('uncaughtException', (err) => {
  console.error('Captured uncaught exception (prevented crash):', err);
});

// SSL Certificate Setup (Self-Signed for HTTPS secure context)
const KEY_FILE = path.join(__dirname, 'key.pem');
const CERT_FILE = path.join(__dirname, 'cert.pem');

if (!fs.existsSync(KEY_FILE) || !fs.existsSync(CERT_FILE)) {
  console.log('Generating self-signed SSL certificate for HTTPS secure context...');
  try {
    execSync(`openssl req -x509 -newkey rsa:2048 -keyout "${KEY_FILE}" -out "${CERT_FILE}" -sha256 -days 365 -nodes -subj "/CN=localhost"`, { stdio: 'pipe' });
    console.log('SSL certificate generated successfully.');
  } catch (e) {
    console.error('Failed to generate SSL certificate:', e.message);
  }
}

let server;
let isHttps = false;

if (fs.existsSync(KEY_FILE) && fs.existsSync(CERT_FILE)) {
  const options = {
    key: fs.readFileSync(KEY_FILE),
    cert: fs.readFileSync(CERT_FILE)
  };
  server = https.createServer(options, app);
  isHttps = true;
  console.log('Server initialized in HTTPS mode.');
} else {
  server = http.createServer(app);
  console.log('Server initialized in HTTP fallback mode.');
}

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});
const SANDBOX_DIR = path.join(__dirname, 'sandbox');

// Ensure sandbox directory exists
if (!fs.existsSync(SANDBOX_DIR)) {
  fs.mkdirSync(SANDBOX_DIR, { recursive: true });
}

// Generate a secure session pairing token
const pairingToken = crypto.randomBytes(8).toString('hex');

// Serve static files from the "public" directory
app.use(express.static(path.join(__dirname, 'public')));

// Fallback route for mobile remote to serve remote.html directly
app.get('/remote', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'remote.html'));
});

// Helper: Get local network IP address (prioritizing Wi-Fi in the 192.168.x.x range)
function getLocalIp() {
  const interfaces = os.networkInterfaces();
  
  // 1. Try to find a Wi-Fi interface in the 192.168 range
  for (const name of Object.keys(interfaces)) {
    if (name.toLowerCase().includes('wifi') || name.toLowerCase().includes('wireless')) {
      for (const iface of interfaces[name]) {
        const family = iface.family;
        if ((family === 'IPv4' || family === 4) && !iface.internal && iface.address.startsWith('192.168.')) {
          return iface.address;
        }
      }
    }
  }

  // 2. Try to find any non-virtual interface in 192.168 range
  for (const name of Object.keys(interfaces)) {
    if (!name.toLowerCase().includes('vmnet') && !name.toLowerCase().includes('virtualbox')) {
      for (const iface of interfaces[name]) {
        const family = iface.family;
        if ((family === 'IPv4' || family === 4) && !iface.internal && iface.address.startsWith('192.168.')) {
          return iface.address;
        }
      }
    }
  }

  // 3. Fallback to any non-internal IPv4 address
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      const family = iface.family;
      if ((family === 'IPv4' || family === 4) && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

const LOCAL_IP = getLocalIp();
const PROTOCOL = isHttps ? 'https' : 'http';
const REMOTE_URL = `${PROTOCOL}://${LOCAL_IP}:${PORT}/remote?token=${pairingToken}`;

console.log('====================================');
console.log('VoiceTerm Server starting...');
console.log(`Local Access URL: ${PROTOCOL}://localhost:${PORT}`);
console.log(`Dashboard Link: ${PROTOCOL}://${LOCAL_IP}:${PORT}`);
console.log(`Secure Mobile Remote URL: ${REMOTE_URL}`);
console.log('====================================');

// Keep track of connected clients
let tvSocket = null;
let remoteSocket = null;
let ptyProcess = null;

// Helper: Read sandbox directory tree recursively
function getFileTree(dir, relativeDir = '') {
  const absoluteDir = path.join(dir, relativeDir);
  const items = fs.readdirSync(absoluteDir);
  const result = [];

  for (const item of items) {
    if (item === 'node_modules' || item === '.git') continue;
    const relPath = path.join(relativeDir, item).replace(/\\/g, '/');
    const absPath = path.join(absoluteDir, item);
    const stat = fs.statSync(absPath);

    if (stat.isDirectory()) {
      result.push({
        name: item,
        path: relPath,
        type: 'directory',
        children: getFileTree(dir, relPath)
      });
    } else {
      result.push({
        name: item,
        path: relPath,
        type: 'file',
        size: stat.size
      });
    }
  }
  return result;
}

// Socket.io Connection Logic
io.on('connection', (socket) => {
  const token = socket.handshake.query.token;
  const isTV = socket.handshake.query.clientType === 'tv';

  if (isTV) {
    console.log('TV Dashboard client connected.');
    tvSocket = socket;

    // Send server IP and Remote URL (to generate QR code)
    socket.emit('init-dashboard', {
      remoteUrl: REMOTE_URL,
      pairingToken,
      localIp: LOCAL_IP,
      port: PORT
    });

    // Send initial file tree
    try {
      socket.emit('file-tree', getFileTree(SANDBOX_DIR));
    } catch (e) {
      console.error('Error reading sandbox tree:', e);
    }

    // Handle PTY creation request from TV Dashboard
    socket.on('start-pty', () => {
      if (ptyProcess) {
        try {
          ptyProcess.kill();
        } catch (e) {
          console.error('Error killing old PTY:', e);
        }
      }

      const shell = os.platform() === 'win32' ? 'cmd.exe' : 'bash';
      
      try {
        ptyProcess = pty.spawn(shell, [], {
          name: 'xterm-color',
          cols: 80,
          rows: 24,
          cwd: SANDBOX_DIR,
          env: process.env
        });

        console.log(`Spawned pseudo-terminal: ${shell}`);

        // Stream terminal output to both TV and Remote
        ptyProcess.onData((data) => {
          io.emit('terminal-data', data);
        });

        ptyProcess.onExit(({ exitCode, signal }) => {
          console.log(`PTY Process exited with code ${exitCode}`);
          io.emit('terminal-data', `\r\n[Process exited with code ${exitCode}]\r\n`);
          ptyProcess = null;
        });
      } catch (e) {
        console.error('Failed to spawn PTY:', e);
        socket.emit('terminal-data', `\r\n[Failed to spawn pseudo-terminal: ${e.message}]\r\n`);
      }
    });

    // Handle terminal resize from TV Dashboard
    socket.on('terminal-resize', (size) => {
      try {
        if (ptyProcess) {
          ptyProcess.resize(size.cols, size.rows);
        }
      } catch (e) {
        console.error('Error resizing PTY:', e);
      }
    });

    // Handle terminal voice inputs that need cleaning/translation
    socket.on('terminal-voice-input', (rawSpeechText) => {
      console.log(`Raw Speech received: "${rawSpeechText}"`);
      translateVoiceToCommandAI(rawSpeechText).then((cleanedCommand) => {
        console.log(`Translated Command: "${cleanedCommand}"`);
        if (ptyProcess) {
          // Output the translated command visually in terminal first
          socket.emit('terminal-data', `\r\n[Voice Command: ${cleanedCommand}]\r\n`);
          ptyProcess.write(cleanedCommand + '\r');
        }
      });
    });

    socket.on('disconnect', () => {
      console.log('TV Dashboard disconnected.');
      if (tvSocket === socket) tvSocket = null;
      if (ptyProcess) {
        try {
          ptyProcess.kill();
        } catch (e) {
          console.error('Error killing PTY on disconnect:', e);
        }
        ptyProcess = null;
      }
    });

  } else {
    // Client is the mobile remote
    // Security check: pairing token must match
    if (token !== pairingToken) {
      console.log(`Unauthenticated connection attempt rejected. Given token: ${token}`);
      socket.disconnect(true);
      return;
    }

    console.log('Secure Mobile Remote connected.');
    remoteSocket = socket;

    // Send connection success acknowledgement
    socket.emit('paired', { success: true });

    // Inform TV dashboard that a remote is paired
    if (tvSocket) {
      tvSocket.emit('remote-status', { connected: true });
    }

    // Handle inputs sent from the mobile remote to the PTY terminal
    socket.on('remote-terminal-input', (data) => {
      if (ptyProcess) {
        ptyProcess.write(data);
      }
    });

    // Handle voice command events parsed from the mobile
    socket.on('voice-command', (commandData) => {
      console.log('Received voice command:', commandData);
      // Forward the voice command to the TV dashboard to perform UI navigation
      if (tvSocket) {
        tvSocket.emit('execute-voice-command', commandData);
      }
    });

    socket.on('disconnect', () => {
      console.log('Mobile Remote disconnected.');
      if (remoteSocket === socket) remoteSocket = null;
      if (tvSocket) {
        tvSocket.emit('remote-status', { connected: false });
      }
    });
  }

  // Handle standard terminal keystrokes from Dashboard keyboard
  socket.on('terminal-input', (data) => {
    if (ptyProcess) {
      ptyProcess.write(data);
    }
  });
});

// Watch sandbox directory for real-time file updates
const watcher = chokidar.watch(SANDBOX_DIR, {
  ignored: /(^|[\/\\])\../, // ignore dotfiles
  persistent: true,
  ignoreInitial: true
});

watcher.on('all', (event, filePath) => {
  const relativePath = path.relative(SANDBOX_DIR, filePath).replace(/\\/g, '/');
  console.log(`File system event [${event}] on: ${relativePath}`);

  // Push updated file tree
  try {
    io.emit('file-tree', getFileTree(SANDBOX_DIR));
  } catch (e) {
    console.error('Error updating tree:', e);
  }

  // If a file is added or changed, stream its contents to update the code viewer
  if (event === 'add' || event === 'change') {
    fs.readFile(filePath, 'utf8', (err, data) => {
      if (!err && tvSocket) {
        tvSocket.emit('file-changed-event', {
          path: relativePath,
          content: data,
          event
        });
      }
    });
  } else if (event === 'unlink') {
    if (tvSocket) {
      tvSocket.emit('file-deleted-event', {
        path: relativePath
      });
    }
  }
});

// Helper: Call Gemini to translate voice text to shell command
function translateVoiceToCommandAI(rawText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Promise.resolve(translateVoiceToCommandRules(rawText));
  }

  return new Promise((resolve) => {
    const postData = JSON.stringify({
      contents: [{
        parts: [{
          text: `Translate this spoken English phrase into a single, clean shell command (bash or powershell) suitable for executing in a terminal.
- Do NOT include any markdown code blocks, explanation, or notes.
- Output only the literal command itself.
- If the user says "run git checkout main", output "git checkout main".
- If the user says "npm install", output "npm install".
- If they say "create folder src", output "mkdir src".
- If they say "create file index.js", output "touch index.js".
- If they say "change directory to sandbox", output "cd sandbox".
- Handle homophones and STT speech errors (e.g. "nvm install" -> "npm install", "get checkout" -> "git checkout").
- Spoken phrase: "${rawText}"`
        }]
      }]
    });

    const options = {
      hostname: 'generativelanguage.googleapis.com',
      port: 443,
      path: `/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          const text = json.candidates[0].content.parts[0].text.trim();
          // Remove potential markdown code ticks
          const cleanCmd = text.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
          resolve(cleanCmd);
        } catch (e) {
          console.error('Failed to parse Gemini response:', e);
          resolve(translateVoiceToCommandRules(rawText)); // Fallback
        }
      });
    });

    req.on('error', (e) => {
      console.error('Gemini API connection error:', e);
      resolve(translateVoiceToCommandRules(rawText)); // Fallback
    });

    req.write(postData);
    req.end();
  });
}

// Helper: Rule-based voice translation (highly comprehensive fallback)
function translateVoiceToCommandRules(rawText) {
  let text = rawText.trim().replace(/[\.\?\!\,\;]$/, '').trim(); // Remove trailing punctuation
  
  // Convert first word to lowercase
  const words = text.split(' ');
  if (words.length > 0) {
    words[0] = words[0].toLowerCase();
    text = words.join(' ');
  }

  // Pre-mapping common typos/homophones
  text = text
    .replace(/^get\b/i, 'git')
    .replace(/^nvm\b/i, 'npm')
    .replace(/^nbx\b/i, 'npx')
    .replace(/^mpx\b/i, 'npx')
    .replace(/^mpm\b/i, 'npm')
    .replace(/^run\b/i, '')
    .trim();

  // Mapping natural voice instructions
  if (text.startsWith('make directory ') || text.startsWith('create folder ') || text.startsWith('make folder ')) {
    const name = text.replace(/^(make directory|create folder|make folder)\s+/i, '');
    return `mkdir ${name}`;
  }
  if (text.startsWith('create file ') || text.startsWith('touch file ')) {
    const name = text.replace(/^(create file|touch file)\s+/i, '');
    return `touch ${name}`;
  }
  if (text.startsWith('change directory to ') || text.startsWith('change folder to ') || text.startsWith('go to directory ')) {
    const name = text.replace(/^(change directory to|change folder to|go to directory)\s+/i, '');
    return `cd ${name}`;
  }
  if (text === 'list files' || text === 'list directory' || text === 'show files') {
    return os.platform() === 'win32' ? 'dir' : 'ls';
  }
  if (text.startsWith('delete file ') || text.startsWith('remove file ')) {
    const name = text.replace(/^(delete file|remove file)\s+/i, '');
    return `rm ${name}`;
  }
  if (text.startsWith('delete folder ') || text.startsWith('remove folder ')) {
    const name = text.replace(/^(delete folder|remove folder)\s+/i, '');
    return `rm -rf ${name}`;
  }

  // Clean common word spellings of punctuation
  text = text
    .replace(/\bdot html\b/gi, '.html')
    .replace(/\bdot css\b/gi, '.css')
    .replace(/\bdot js\b/gi, '.js')
    .replace(/\bdot jsx\b/gi, '.jsx')
    .replace(/\bdot ts\b/gi, '.ts')
    .replace(/\bdot tsx\b/gi, '.tsx')
    .replace(/\bdot json\b/gi, '.json')
    .replace(/\bdot md\b/gi, '.md');

  return text;
}

// Start the server
server.listen(PORT, '0.0.0.0', () => {
  const protocol = isHttps ? 'https' : 'http';
  console.log(`VoiceTerm backend listening on ${protocol}://localhost:${PORT}`);
});
