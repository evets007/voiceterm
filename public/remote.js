// Parse token from URL query string
const urlParams = new URLSearchParams(window.location.search);
const token = urlParams.get('token');

// Elements
const errorScreen = document.getElementById('error-screen');
const statusBadge = document.getElementById('status-badge');
const micBtn = document.getElementById('mic-btn');
const transcriptBox = document.getElementById('transcript');

const focusTermBtn = document.getElementById('focus-term-btn');
const focusBrowserBtn = document.getElementById('focus-browser-btn');
const focusFilesBtn = document.getElementById('focus-files-btn');

const yesBtn = document.getElementById('yes-btn');
const noBtn = document.getElementById('no-btn');
const enterBtn = document.getElementById('enter-btn');
const sigintBtn = document.getElementById('sigint-btn');

const scrollUpBtn = document.getElementById('scroll-up-btn');
const scrollDownBtn = document.getElementById('scroll-down-btn');
const clearBtn = document.getElementById('clear-btn');

// Security Check: If token is missing, block connection
if (!token) {
  errorScreen.classList.remove('hidden');
  document.getElementById('error-message').textContent = 'Security Pairing Token is missing. Please scan the QR code on the TV screen again.';
}

// Establish Socket connection
const socket = io({
  query: { token, clientType: 'remote' }
});

// Connection state handling
socket.on('connect', () => {
  console.log('Connected to backend server');
});

socket.on('paired', (data) => {
  if (data.success) {
    statusBadge.classList.add('paired');
    statusBadge.textContent = 'Paired with TV';
    errorScreen.classList.add('hidden');
  }
});

socket.on('disconnect', () => {
  statusBadge.classList.remove('paired');
  statusBadge.textContent = 'Disconnected';
});

socket.on('connect_error', () => {
  statusBadge.classList.remove('paired');
  statusBadge.textContent = 'Authentication Failed';
  errorScreen.classList.remove('hidden');
  document.getElementById('error-message').textContent = 'Session authentication failed. The pairing token might have expired or the server restarted. Please scan the new QR Code.';
});

// Setup Speech Recognition
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let isListening = false;

if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.lang = 'en-US';

  recognition.onstart = () => {
    isListening = true;
    micBtn.classList.add('listening');
    transcriptBox.textContent = 'Listening... Speak command.';
  };

  recognition.onend = () => {
    isListening = false;
    micBtn.classList.remove('listening');
  };

  recognition.onerror = (e) => {
    console.error('Speech recognition error:', e);
    isListening = false;
    micBtn.classList.remove('listening');
    if (e.error === 'not-allowed') {
      transcriptBox.textContent = 'Mic access denied.';
    } else {
      transcriptBox.textContent = `Error: ${e.error}`;
    }
  };

  recognition.onresult = (e) => {
    const transcript = e.results[0][0].transcript;
    transcriptBox.textContent = `"${transcript}"`;
    
    // Send voice command text to server
    socket.emit('voice-command', { text: transcript });
  };
} else {
  transcriptBox.textContent = 'Voice Input unsupported in this browser.';
  micBtn.style.opacity = '0.5';
  micBtn.style.pointerEvents = 'none';
}

// Mic toggle click handler
micBtn.addEventListener('click', () => {
  if (!recognition) return;
  
  if (isListening) {
    recognition.stop();
  } else {
    try {
      recognition.start();
    } catch (e) {
      console.error(e);
    }
  }
});

// Layout Selection Actions
function setActiveLayoutButton(activeBtn) {
  [focusTermBtn, focusBrowserBtn, focusFilesBtn].forEach(btn => {
    btn.classList.remove('active');
  });
  activeBtn.classList.add('active');
}

focusTermBtn.addEventListener('click', () => {
  setActiveLayoutButton(focusTermBtn);
  socket.emit('voice-command', { text: 'focus terminal' });
});

focusBrowserBtn.addEventListener('click', () => {
  setActiveLayoutButton(focusBrowserBtn);
  socket.emit('voice-command', { text: 'focus browser' });
});

focusFilesBtn.addEventListener('click', () => {
  setActiveLayoutButton(focusFilesBtn);
  socket.emit('voice-command', { text: 'focus files' });
});

// Quick Keystrokes Terminal controls (Sent straight to PTY stdin)
yesBtn.addEventListener('click', () => {
  socket.emit('remote-terminal-input', 'y\r');
  transcriptBox.textContent = 'Sent: y (Approve)';
});

noBtn.addEventListener('click', () => {
  socket.emit('remote-terminal-input', 'n\r');
  transcriptBox.textContent = 'Sent: n (Deny)';
});

enterBtn.addEventListener('click', () => {
  socket.emit('remote-terminal-input', '\r');
  transcriptBox.textContent = 'Sent: Enter';
});

sigintBtn.addEventListener('click', () => {
  socket.emit('remote-terminal-input', '\x03');
  transcriptBox.textContent = 'Sent: Ctrl+C (SIGINT)';
});

// Navigation actions
scrollUpBtn.addEventListener('click', () => {
  socket.emit('voice-command', { text: 'scroll up' });
});

scrollDownBtn.addEventListener('click', () => {
  socket.emit('voice-command', { text: 'scroll down' });
});

clearBtn.addEventListener('click', () => {
  socket.emit('remote-terminal-input', 'clear\r');
  transcriptBox.textContent = 'Sent: Clear screen';
});
