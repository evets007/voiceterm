// Establish WebSocket connection telling the server we are the TV dashboard
const socket = io({
  query: { clientType: 'tv' }
});

// State Management
let currentPanel = 'terminal'; // 'terminal', 'browser', or 'files'
let currentRightView = 'browser'; // 'browser' or 'files'
let term = null;
let fitAddon = null;

// DOM Elements
const remoteIndicator = document.getElementById('remote-indicator');
const activePanelName = document.getElementById('active-panel-name');
const pairingOverlay = document.getElementById('pairing-overlay');
const qrcodeContainer = document.getElementById('qrcode-container');
const remoteUrlText = document.getElementById('remote-url-text');
const fileTreeEl = document.getElementById('file-tree');
const browserIframe = document.getElementById('browser-iframe');
const browserUrlInput = document.getElementById('browser-url');
const browserRefreshBtn = document.getElementById('browser-refresh');
const browserBackBtn = document.getElementById('browser-back');
const toastEl = document.getElementById('voice-toast');
const toastTextEl = document.getElementById('toast-text');

// Views toggle elements
const rightViewBrowser = document.getElementById('right-view-browser');
const rightViewFiles = document.getElementById('right-view-files');
const btnShowFiles = document.getElementById('btn-show-files');
const btnShowBrowser = document.getElementById('btn-show-browser');

// Initialize Terminal
function initTerminal() {
  term = new Terminal({
    theme: {
      background: '#000000',
      foreground: '#00ffcc',
      cursor: '#00ffcc',
      selectionBackground: 'rgba(0, 245, 212, 0.3)'
    },
    fontFamily: '"Fira Code", monospace',
    fontSize: 18,
    cursorBlink: true,
    rows: 24,
    cols: 80
  });

  fitAddon = new FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open(document.getElementById('terminal-container'));
  fitAddon.fit();

  // Handle local keyboard input into the terminal
  term.onData(data => {
    socket.emit('terminal-input', data);
  });

  // Intercept Ctrl+V inside the terminal to paste clipboard text
  term.attachCustomKeyEventHandler((arg) => {
    if (arg.ctrlKey && arg.code === 'KeyV' && arg.type === 'keydown') {
      navigator.clipboard.readText().then(text => {
        socket.emit('terminal-input', text);
      }).catch(err => {
        console.error('Failed to read clipboard:', err);
      });
      return false; // Prevent default paste behavior
    }
    return true;
  });

  // Handle window resizing
  window.addEventListener('resize', () => {
    fitAddon.fit();
    socket.emit('terminal-resize', {
      cols: term.cols,
      rows: term.rows
    });
  });

  // Fit terminal after short delay
  setTimeout(() => {
    fitAddon.fit();
    socket.emit('terminal-resize', {
      cols: term.cols,
      rows: term.rows
    });
  }, 500);
}

// Global Paste Event Listener (captures standard paste events when terminal is focused)
window.addEventListener('paste', (e) => {
  if (currentPanel === 'terminal') {
    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (text) {
      socket.emit('terminal-input', text);
      e.preventDefault();
    }
  }
});

// Render Folder Tree List
function renderFileTree(tree, container = fileTreeEl) {
  container.innerHTML = '';
  if (!tree || tree.length === 0) {
    container.innerHTML = '<div class="tree-empty">No files created yet. Speak to create one!</div>';
    return;
  }

  function createTreeNodes(items, parentEl) {
    const list = document.createElement('div');
    list.style.display = 'flex';
    list.style.flexDirection = 'column';

    items.forEach(item => {
      const row = document.createElement('div');
      row.className = `tree-item ${item.type === 'file' ? 'tree-item-file' : 'tree-item-dir'}`;
      
      const icon = item.type === 'directory' ? '📁' : '📄';
      row.innerHTML = `<span>${icon} ${item.name}</span>`;

      // Make file tree interactive (clicks can execute custom helper logs or trigger file reads)
      if (item.type === 'file') {
        row.addEventListener('click', () => {
          // Tell terminal to open/edit file using voice equivalent
          socket.emit('terminal-input', `code "${item.path}"\r`);
          showVoiceToast(`Opening: ${item.name}`);
        });
      }

      parentEl.appendChild(row);

      // Recursive folder children
      if (item.type === 'directory' && item.children && item.children.length > 0) {
        const subContainer = document.createElement('div');
        subContainer.style.paddingLeft = '15px';
        subContainer.style.borderLeft = '1px solid var(--border-color)';
        subContainer.style.marginLeft = '8px';
        createTreeNodes(item.children, subContainer);
        parentEl.appendChild(subContainer);
      }
    });
  }

  createTreeNodes(tree, container);
}

// Toggle sub-views inside the Right Pane
function showRightView(viewType) {
  currentRightView = viewType;
  if (viewType === 'files') {
    rightViewBrowser.classList.add('hidden');
    rightViewFiles.classList.remove('hidden');
  } else {
    rightViewFiles.classList.add('hidden');
    rightViewBrowser.classList.remove('hidden');
  }
}

// Panel Focus Management
function focusPanel(panelId) {
  currentPanel = panelId;
  
  const paneTerminal = document.getElementById('pane-terminal');
  const paneRight = document.getElementById('pane-right');
  
  paneTerminal.classList.remove('active-pane');
  paneRight.classList.remove('active-pane');

  if (panelId === 'terminal') {
    paneTerminal.classList.add('active-pane');
    activePanelName.textContent = 'Terminal';
    if (term) {
      term.focus();
    }
  } else {
    // Focus is on the right side pane (either files or browser)
    paneRight.classList.add('active-pane');
    if (panelId === 'files') {
      showRightView('files');
      activePanelName.textContent = 'Files Explorer';
    } else {
      showRightView('browser');
      activePanelName.textContent = 'Browser';
    }
  }
}

// Button click toggle handlers
btnShowFiles.addEventListener('click', () => {
  focusPanel('files');
});

btnShowBrowser.addEventListener('click', () => {
  focusPanel('browser');
});

// Toast Voice Feedback
function showVoiceToast(text, duration = 3000) {
  toastTextEl.textContent = text;
  toastEl.classList.remove('hidden');
  
  if (window.toastTimeout) {
    clearTimeout(window.toastTimeout);
  }
  
  window.toastTimeout = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, duration);
}

// Handle socket initializations
socket.on('init-dashboard', (data) => {
  const currentOrigin = window.location.origin;
  const remoteUrl = `${currentOrigin}/remote?token=${data.pairingToken}`;
  
  console.log('Server Connection Initialized. Pairing link:', remoteUrl);
  
  // Draw QR Code
  qrcodeContainer.innerHTML = '';
  new QRCode(qrcodeContainer, {
    text: remoteUrl,
    width: 200,
    height: 200,
    colorDark: '#05050d',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.H
  });

  remoteUrlText.textContent = remoteUrl;
});

// State for remote connection
let hasPairedOnce = false;

// Update Remote Status Badge
socket.on('remote-status', (status) => {
  if (status.connected) {
    remoteIndicator.classList.remove('disconnected');
    remoteIndicator.classList.add('connected');
    remoteIndicator.querySelector('.badge-text').textContent = 'Remote Paired';
    pairingOverlay.classList.add('hidden'); // Hide pairing modal
    showVoiceToast('Remote controller connected!');
    hasPairedOnce = true;
  } else {
    remoteIndicator.classList.remove('connected');
    remoteIndicator.classList.add('disconnected');
    remoteIndicator.querySelector('.badge-text').textContent = 'Remote Disconnected';
    // Only show pairing modal automatically on very first startup
    if (!hasPairedOnce) {
      pairingOverlay.classList.remove('hidden');
    }
  }
});

// Click remote status badge in header to manually open pairing overlay
remoteIndicator.addEventListener('click', () => {
  pairingOverlay.classList.remove('hidden');
});

// Click local mic status badge in header to toggle local speech recognition
const localMicIndicator = document.getElementById('local-mic-indicator');
localMicIndicator.addEventListener('click', () => {
  toggleLocalMic();
});

// Continue with Local Mic button on overlay card
document.getElementById('btn-close-overlay').addEventListener('click', () => {
  pairingOverlay.classList.add('hidden');
  hasPairedOnce = true; // Mark as paired once to prevent auto-popup
  initLocalMic();
});

// Local Microphone / Speech Recognition engine
let localMicRecognition = null;
let isLocalMicActive = false;

function initLocalMic() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showVoiceToast('Local speech recognition unsupported in this browser.');
    return;
  }

  if (localMicRecognition) return; // Already initialized

  localMicRecognition = new SpeechRecognition();
  localMicRecognition.continuous = false; // Recognizes single commands
  localMicRecognition.interimResults = false;
  localMicRecognition.lang = 'en-US';

  localMicRecognition.onstart = () => {
    isLocalMicActive = true;
    localMicIndicator.classList.remove('disconnected');
    localMicIndicator.classList.add('connected');
    localMicIndicator.querySelector('.badge-text').textContent = 'Local Mic On';
    showVoiceToast('Local microphone listening...');
  };

  localMicRecognition.onend = () => {
    // Automatically restart if it was kept active by user
    if (isLocalMicActive) {
      try {
        localMicRecognition.start();
      } catch (e) {
        console.error('Error restarting local mic:', e);
      }
    } else {
      localMicIndicator.classList.remove('connected');
      localMicIndicator.classList.add('disconnected');
      localMicIndicator.querySelector('.badge-text').textContent = 'Local Mic Off';
    }
  };

  localMicRecognition.onerror = (e) => {
    console.error('Local mic speech error:', e);
    if (e.error === 'not-allowed') {
      showVoiceToast('Mic permission blocked. Please allow mic in browser settings.');
      isLocalMicActive = false;
    }
  };

  localMicRecognition.onresult = (e) => {
    const transcript = e.results[0][0].transcript;
    console.log('Local speech result:', transcript);
    handleSpeechInput(transcript);
  };

  // Start listening
  isLocalMicActive = true;
  localMicRecognition.start();
}

function toggleLocalMic() {
  if (!localMicRecognition) {
    initLocalMic();
    return;
  }

  if (isLocalMicActive) {
    isLocalMicActive = false;
    localMicRecognition.stop();
    localMicIndicator.classList.remove('connected');
    localMicIndicator.classList.add('disconnected');
    localMicIndicator.querySelector('.badge-text').textContent = 'Local Mic Off';
    showVoiceToast('Local microphone disabled');
  } else {
    isLocalMicActive = true;
    try {
      localMicRecognition.start();
    } catch (e) {
      console.error(e);
    }
  }
}

// Unified Voice Command Parser (Handles Local & Mobile Remote inputs)
function handleSpeechInput(rawText) {
  console.log('Processing speech input:', rawText);
  const text = rawText.toLowerCase().trim();

  // Show voice feedback toast on screen
  showVoiceToast(`Speech: "${rawText}"`);

  // 1. Focus layout switches
  if (text.includes('focus terminal') || text.includes('go to terminal') || text.includes('switch to terminal')) {
    focusPanel('terminal');
    return;
  }
  if (text.includes('focus browser') || text.includes('go to browser') || text.includes('switch to browser') || text.includes('show browser')) {
    focusPanel('browser');
    return;
  }
  if (text.includes('focus files') || text.includes('go to files') || text.includes('switch to files') || text.includes('show files') || text.includes('focus explorer')) {
    focusPanel('files');
    return;
  }

  // 2. Scroll actions
  if (text.startsWith('scroll')) {
    const scrollDown = text.includes('down');
    const scrollAmount = text.includes('page') ? 400 : 150;
    const direction = scrollDown ? 1 : -1;

    if (currentPanel === 'files') {
      const filesBody = document.querySelector('.files-body');
      filesBody.scrollBy({ top: scrollAmount * direction, behavior: 'smooth' });
    } else if (currentPanel === 'browser') {
      try {
        browserIframe.contentWindow.scrollBy({ top: scrollAmount * direction, behavior: 'smooth' });
      } catch (e) {
        const browserBody = document.querySelector('.browser-body');
        browserBody.scrollBy({ top: scrollAmount * direction, behavior: 'smooth' });
      }
    } else if (currentPanel === 'terminal' && term) {
      term.scrollLines(scrollDown ? 5 : -5);
    }
    return;
  }

  // 3. Browser address navigation ("go to ", "go ", "open ")
  if (text.startsWith('open ') || text.startsWith('go to ') || text.startsWith('go ')) {
    let url = rawText.trim();
    if (url.toLowerCase().startsWith('open ')) url = url.slice(5);
    else if (url.toLowerCase().startsWith('go to ')) url = url.slice(6);
    else if (url.toLowerCase().startsWith('go ')) url = url.slice(3);

    url = url.trim().replace(/\s+/g, ''); // Remove spaces
    if (!url.startsWith('http')) {
      if (url.includes('localhost') || url.includes('192.168.')) {
        url = 'http://' + url;
      } else {
        url = 'https://' + url;
      }
    }
    browserIframe.src = url;
    browserUrlInput.value = url;
    focusPanel('browser');
    return;
  }

  if (text.includes('refresh browser') || text.includes('reload page') || text.includes('refresh page')) {
    browserIframe.src = browserIframe.src;
    showVoiceToast('Browser page reloaded');
    return;
  }

  if (text.startsWith('search ')) {
    const query = encodeURIComponent(rawText.replace(/search\s+/i, '').trim());
    const searchUrl = `https://www.google.com/search?q=${query}&igu=1`;
    browserIframe.src = searchUrl;
    browserUrlInput.value = searchUrl;
    focusPanel('browser');
    return;
  }

  // 4. Default: If Terminal panel is active, write to terminal PTY
  if (currentPanel === 'terminal') {
    socket.emit('terminal-voice-input', rawText);
  }
}

// Receive Voice command from mobile remote
socket.on('execute-voice-command', (data) => {
  handleSpeechInput(data.text);
});

// Receive Terminal Output
socket.on('terminal-data', (data) => {
  if (term) {
    term.write(data);
  }
});

// Receive File Tree Updates
socket.on('file-tree', (tree) => {
  renderFileTree(tree);
});

// Address Bar Controls
browserRefreshBtn.addEventListener('click', () => {
  browserIframe.src = browserIframe.src;
});

browserUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    let url = browserUrlInput.value.trim();
    if (!/^https?:\/\//i.test(url)) {
      url = 'http://' + url;
    }
    browserIframe.src = url;
    browserUrlInput.value = url;
  }
});

// Request PTY spawn on socket connection (and reconnection)
socket.on('connect', () => {
  console.log('Socket connected. Spawning PTY terminal...');
  socket.emit('start-pty');
  
  if (term && fitAddon) {
    setTimeout(() => {
      fitAddon.fit();
      socket.emit('terminal-resize', {
        cols: term.cols,
        rows: term.rows
      });
    }, 200);
  }
});

// Kick off terminal load
initTerminal();
// Set terminal focus initially
focusPanel('terminal');
