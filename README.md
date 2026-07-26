# VoiceTerm

VoiceTerm is a voice-controlled smart terminal and development dashboard. It features an interactive shell on the left pane and a togglable right pane (Web Browser & Files Explorer). 

It is designed for hands-free coding and monitoring from a large screen, allowing you to execute commands and navigate layouts using voice prompts (either locally or via a secure paired mobile phone remote).

---

## Key Features

1. **Dual-Pane Interface**:
   * **Interactive Terminal** (Left): A fully functional shell session (`cmd.exe` on Windows, `bash` on macOS/Linux) running inside a pseudo-terminal (`node-pty`) and rendered with `xterm.js`.
   * **Togglable Right Pane**: Switch between a **Mini Browser** (for testing web previews or searching the web) and a **Files Explorer** (folder tree viewer).

2. **Unified Voice Control & Navigation**:
   * Control-plane commands work globally to navigate panels:
     * *"focus terminal"* / *"go to terminal"*
     * *"focus browser"* / *"go to browser"*
     * *"focus files"* / *"show files"*
     * *"scroll up"* / *"scroll down"*
     * *"go to google.com"* / *"go localhost:3000"* / *"open [url]"*
     * *"search [query]"*
   * **Data-Plane Guard**: When the Terminal pane is focused, any spoken text that isn't a navigation command is captured, translated, and typed into the terminal. Speaking voice commands is muted when focused on other panels.

3. **Smart Command Translation Engine**:
   * Conversational cleanups: Removes spoken punctuation, lowercases starting letters, and corrects homophones (e.g. *"get status"* -> `git status`, *"nbx install"* -> `npx install`).
   * **AI-Powered Translations**: If a `GEMINI_API_KEY` is provided in the environment, the server calls the Gemini API to translate natural language voice prompts (e.g., *"make a new directory called source"*) into shell commands (e.g., `mkdir source`).

4. **Local & Remote Microphone Support**:
   * **Local Mic**: Click the **Local Mic Off** badge in the header to activate voice control using your computer's built-in microphone.
   * **Mobile Remote**: Scan the secure QR code on startup to pair a smartphone. The mobile app acts as a wireless microphone with tactile D-pad scrolling and quick-keys (Yes, No, Enter, Ctrl+C).

5. **Keyboard & Pasting Support**:
   * Standard typing is fully supported in the terminal.
   * Intercepts `Ctrl+V` / `Cmd+V` key binds and window paste events to paste clipboard contents directly into the PTY stream.

---

## System Architecture

```
 +----------------------------------------------------------------+
 |                         TV/MONITOR DASHBOARD                   |
 |  +--------------------------+-------------------------------+  |
 |  |                          |  Sub-view: Mini Browser       |  |
 |  |    PTY TERMINAL          |             OR                |  |
 |  |    (xterm.js)            |  Sub-view: Files Explorer     |  |
 |  +--------------------------+-------------------------------+  |
 +------------------------------^---------------------------------+
                                | Websockets (Socket.io)
                                v
 +----------------------------------------------------------------+
 |                         BACKEND SERVER                         |
 |  +-----------------+  +------------------+  +---------------+  |
 |  | node-pty Process|  | Directory Watcher|  | Gemini API    |  |
 |  | (CMD/Bash Shell)|  | (chokidar)       |  | Translator    |  |
 |  +-----------------+  +------------------+  +---------------+  |
 +------------------------------^---------------------------------+
                                | Websockets (Secure Token)
                                v
 +----------------------------------------------------------------+
 |                      SECURE MOBILE REMOTE                      |
 |  * Push-to-Talk Web Speech API mic                             |
 |  * Focus switches & PTY hotkeys (y/n, Enter, Ctrl+C)           |
 +----------------------------------------------------------------+
```

---

## Installation & Running

### 1. Install Dependencies
Clone the repository and install the npm packages:
```bash
npm install
```

### 2. Configure Gemini API Key (Optional)
To enable smart natural language voice-to-command translations, set your Gemini API key in your terminal environment:

**Windows (PowerShell):**
```powershell
$env:GEMINI_API_KEY="your-api-key-here"
```

**macOS/Linux:**
```bash
export GEMINI_API_KEY="your-api-key-here"
```

### 3. Start the Server
```bash
npm start
```
The server will start listening on port `3000`. It will output the Dashboard URL and a secure Remote URL containing a dynamic pairing token.

---

## Exposing for Mobile Microphone (Secure Context)

Modern browsers (like iOS Safari and Android Chrome) **restrict microphone access** to Secure Contexts (`localhost` or `https://` protocols). To use your phone as a voice remote, you must run the server over HTTPS.

The easiest way to do this in local development is using a **Cloudflare Tunnel**:
1. Open a second terminal window and run:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
2. Cloudflare will output a public HTTPS URL (e.g. `https://xxx.trycloudflare.com`).
3. Open this HTTPS URL in your TV/Monitor browser.
4. Scan the QR code displayed on screen with your phone. The phone will pair over a secure HTTPS connection, enabling microphone access out of the box.
