const mineflayer = require('mineflayer');
const { Movements, pathfinder, goals } = require('mineflayer-pathfinder');
const { GoalBlock, GoalNear, GoalFollow } = goals;
const config = require('./settings.json');
const express = require('express');
const http = require('http');
const https = require('https');

// ============================================================
// HIS AREA (the box he stays in). Change in settings.json -> "area"
// ============================================================
const AREA = (() => {
  const a = config.area || { x1: -3.7, x2: 3.7, z1: 10, z2: 20, y: 63 };
  return {
    minX: Math.min(a.x1, a.x2),
    maxX: Math.max(a.x1, a.x2),
    minZ: Math.min(a.z1, a.z2),
    maxZ: Math.max(a.z1, a.z2),
    y: a.y
  };
})();

const AREA_CENTER = {
  x: Math.floor((AREA.minX + AREA.maxX) / 2),
  y: Math.floor(AREA.y),
  z: Math.floor((AREA.minZ + AREA.maxZ) / 2)
};

// keeps a point inside the box (margin = blocks away from the walls)
function clampToArea(x, z, margin = 0.5) {
  return {
    x: Math.min(Math.max(x, AREA.minX + margin), AREA.maxX - margin),
    z: Math.min(Math.max(z, AREA.minZ + margin), AREA.maxZ - margin)
  };
}

// is a position inside the box? (extra > 0 makes the box bigger)
function insideArea(pos, extra = 0) {
  return pos.x >= AREA.minX - extra && pos.x <= AREA.maxX + extra &&
         pos.z >= AREA.minZ - extra && pos.z <= AREA.maxZ + extra;
}

// ============================================================
// EXPRESS SERVER - Keep Render/Aternos alive
// ============================================================
const app = express();
const PORT = process.env.PORT || 5000;

// Bot state tracking
let botState = {
  connected: false,
  lastActivity: Date.now(),
  reconnectAttempts: 0,
  startTime: Date.now(),
  errors: [],
  sleeping: false,
  fighting: false,
  busy: false
};

// Health check endpoint for monitoring
app.get('/', (req, res) => {
  // "Blue Teal Shadow" Theme - Live Dashboard
  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>${config.name} Status</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          body { 
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; 
            background: #0f172a; 
            color: #f8fafc; 
            display: flex; 
            justify-content: center; 
            align-items: center; 
            height: 100vh; 
            margin: 0; 
            overflow: hidden;
          }
          .container {
            background: #1e293b;
            padding: 40px;
            border-radius: 20px;
            box-shadow: 0 0 50px rgba(45, 212, 191, 0.2);
            text-align: center;
            width: 400px;
            border: 1px solid #334155;
            transition: box-shadow 0.3s ease;
          }
          h1 { margin-bottom: 30px; font-size: 24px; color: #ccfbf1; display: flex; align-items: center; justify-content: center; gap: 10px; }
          .stat-card {
            background: #0f172a;
            padding: 15px;
            margin: 15px 0;
            border-radius: 12px;
            border-left: 5px solid #2dd4bf;
            text-align: left;
            box-shadow: 5px 5px 15px rgba(0, 0, 0, 0.3);
            position: relative;
            overflow: hidden;
          }
          .label { font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px; }
          .value { font-size: 18px; font-weight: bold; color: #2dd4bf; text-shadow: 0 0 10px rgba(45, 212, 191, 0.5); margin-top: 5px; }
          .status-dot { 
            height: 12px; width: 12px; 
            border-radius: 50%; 
            display: inline-block; 
            margin-right: 8px;
            box-shadow: 0 0 10px currentColor;
            transition: color 0.3s ease, box-shadow 0.3s ease;
            background-color: currentColor;
          }
          #live-indicator { background-color: currentColor; }
          
          .pulse { animation: pulse 2s infinite; }
          @keyframes pulse {
            0% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.5; transform: scale(1.1); }
            100% { opacity: 1; transform: scale(1); }
          }
          .btn-guide {
            display: inline-block; margin-top: 20px; padding: 12px 24px; 
            background: #2dd4bf; color: #0f172a; text-decoration: none; 
            border-radius: 8px; font-weight: bold; 
            box-shadow: 0 0 15px rgba(45, 212, 191, 0.4);
            transition: transform 0.2s;
          }
          .btn-guide:hover { transform: translateY(-2px); }
          .connection-bar {
            height: 4px; background: #334155; width: 100%; margin-top: 20px; border-radius: 2px; overflow: hidden;
          }
          .connection-fill {
            height: 100%; width: 100%; background: #2dd4bf;
            animation: loading 2s infinite linear;
            transform-origin: 0% 50%;
          }
          @keyframes loading {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(100%); }
          }
        </style>
      </head>
      <body>
        <div class="container" id="main-container">
          <h1>
            <span id="live-indicator" class="status-dot pulse" style="color: #ef4444;"></span> 
            ${config.name}
          </h1>
          
          <div class="stat-card">
            <div class="label">Status</div>
            <div class="value" id="status-text">Connecting...</div>
          </div>

          <div class="stat-card">
            <div class="label">Uptime</div>
            <div class="value" id="uptime-text">0h 0m 0s</div>
          </div>

          <div class="stat-card">
            <div class="label">Coordinates</div>
            <div class="value" id="coords-text">Waiting...</div>
          </div>

          <div class="stat-card">
            <div class="label">Server</div>
            <div class="value">${config.server.ip}</div>
          </div>

          <a href="/tutorial" class="btn-guide">View Setup Guide</a>
          
          <div class="connection-bar">
            <div class="connection-fill" id="activity-bar"></div>
          </div>
          
          <p style="color: #64748b; font-size: 12px; margin-top: 15px;">
            Live connection to Bot Process
          </p>
        </div>

        <script>
          const formatUptime = (seconds) => {
            const h = Math.floor(seconds / 3600);
            const m = Math.floor((seconds % 3600) / 60);
            const s = seconds % 60;
            return \`\${h}h \${m}m \${s}s\`;
          };

          const updateStats = async () => {
            try {
              const res = await fetch('/health');
              const data = await res.json();
              
              const statusText = document.getElementById('status-text');
              const uptimeText = document.getElementById('uptime-text');
              const coordsText = document.getElementById('coords-text');
              const liveDot = document.getElementById('live-indicator');
              const container = document.getElementById('main-container');

              // Update Status
              if (data.status === 'connected') {
                statusText.innerHTML = '<span class="status-dot" style="color: #4ade80;"></span> Online & Running';
                statusText.style.color = '#2dd4bf';
                liveDot.style.color = '#4ade80';
                container.style.boxShadow = '0 0 50px rgba(45, 212, 191, 0.2)';
              } else {
                statusText.innerHTML = '<span class="status-dot" style="color: #f87171;"></span> Reconnecting...';
                statusText.style.color = '#f87171';
                liveDot.style.color = '#f87171';
                container.style.boxShadow = '0 0 50px rgba(248, 113, 113, 0.2)';
              }

              // Update Uptime
              uptimeText.innerText = formatUptime(data.uptime);

              // Update Coords
              if (data.coords) {
                coordsText.innerText = \`Coords: \${Math.floor(data.coords.x)}, \${Math.floor(data.coords.y)}, \${Math.floor(data.coords.z)}\`;
              } else {
                coordsText.innerText = 'Unknown Location';
              }

            } catch (e) {
              document.getElementById('status-text').innerText = 'System Offline';
              document.getElementById('live-indicator').style.color = '#64748b';
            }
          };

          // Poll every 1 second
          setInterval(updateStats, 1000);
          updateStats();
        </script>
      </body>
    </html>
  `);
});

app.get('/tutorial', (req, res) => {
  res.send(`
    <html>
      <head>
        <title>${config.name} - Setup Guide</title>
        <style>
          body { font-family: 'Segoe UI', sans-serif; background: #0f172a; color: #cbd5e1; padding: 40px; max-width: 800px; margin: 0 auto; line-height: 1.6; }
          h1, h2 { color: #2dd4bf; }
          h1 { border-bottom: 2px solid #334155; padding-bottom: 10px; }
          .card { background: #1e293b; padding: 25px; border-radius: 12px; margin-bottom: 20px; border: 1px solid #334155; }
          a { color: #38bdf8; text-decoration: none; }
          code { background: #334155; padding: 2px 6px; border-radius: 4px; color: #e2e8f0; font-family: monospace; }
          .btn-home { display: inline-block; margin-bottom: 20px; padding: 8px 16px; background: #334155; color: white; border-radius: 6px; text-decoration: none; }
        </style>
      </head>
      <body>
        <a href="/" class="btn-home">Back to Dashboard</a>
        <h1>Setup Guide (Under 15 Minutes)</h1>
        
        <div class="card">
          <h2>Step 1: Configure Aternos</h2>
          <ol>
            <li>Go to <strong>Aternos</strong>.</li>
            <li>Install <strong>Paper/Bukkit</strong> software.</li>
            <li>Enable <strong>Cracked</strong> mode (Green Switch).</li>
            <li>Install Plugins: <code>ViaVersion</code>, <code>ViaBackwards</code>, <code>ViaRewind</code>.</li>
          </ol>
        </div>

        <div class="card">
          <h2>Step 2: GitHub Setup</h2>
          <ol>
            <li>Download this code as ZIP and extract.</li>
            <li>Edit <code>settings.json</code> with your IP/Port.</li>
            <li>Upload all files to a new <strong>GitHub Repository</strong>.</li>
          </ol>
        </div>

        <div class="card">
          <h2>Step 3: Render (Free 24/7 Hosting)</h2>
          <ol>
            <li>Go to <a href="https://render.com" target="_blank">Render.com</a> and create a Web Service.</li>
            <li>Connect your GitHub.</li>
            <li>Build Command: <code>npm install</code></li>
            <li>Start Command: <code>npm start</code></li>
            <li><strong>Magic:</strong> The bot automatically pings itself to stay awake!</li>
          </ol>
        </div>
        
        <p style="text-align: center; margin-top: 40px; color: #64748b;">AFK Bot Dashboard</p>
      </body>
    </html>
  `);
});

app.get('/health', (req, res) => {
  res.json({
    status: botState.connected ? 'connected' : 'disconnected',
    uptime: Math.floor((Date.now() - botState.startTime) / 1000),
    coords: (bot && bot.entity) ? bot.entity.position : null,
    lastActivity: botState.lastActivity,
    reconnectAttempts: botState.reconnectAttempts,
    memoryUsage: process.memoryUsage().heapUsed / 1024 / 1024
  });
});

app.get('/ping', (req, res) => res.send('pong'));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[Server] HTTP server started on port ${PORT}`);
});

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${m}m ${s}s`;
}

// ============================================================
// SELF-PING - Prevent Render from sleeping
// ============================================================
const SELF_PING_INTERVAL = 10 * 60 * 1000; // 10 minutes

function startSelfPing() {
  setInterval(() => {
    const url = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
    const protocol = url.startsWith('https') ? https : http;

    protocol.get(`${url}/ping`, () => {}).on('error', (err) => {
      console.log(`[KeepAlive] Self-ping failed: ${err.message}`);
    });
  }, SELF_PING_INTERVAL);
  console.log('[KeepAlive] Self-ping system started (every 10 min)');
}

startSelfPing();

// ============================================================
// MEMORY MONITORING
// ============================================================
setInterval(() => {
  const mem = process.memoryUsage();
  const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(2);
  console.log(`[Memory] Heap: ${heapMB} MB`);
}, 5 * 60 * 1000);

// ============================================================
// BOT CREATION WITH RECONNECTION LOGIC
// ============================================================
let bot = null;
let activeIntervals = [];
let reconnectTimeout = null;
let connectionTimeout = null;
let isReconnecting = false;

function clearAllIntervals() {
  console.log(`[Cleanup] Clearing ${activeIntervals.length} intervals`);
  activeIntervals.forEach(id => (id && id.stop ? id.stop() : clearInterval(id)));
  activeIntervals = [];
}

// Runs fn at RANDOM times between min and max ms (looks more human than a fixed timer)
function addRandomLoop(fn, min, max) {
  let stopped = false;
  const handle = {
    t: null,
    stop() { stopped = true; clearTimeout(handle.t); }
  };
  const next = () => min + Math.random() * (max - min);
  const tick = () => {
    if (stopped) return;
    try { fn(); } catch (e) { console.log('[Loop] Error:', e.message); }
    handle.t = setTimeout(tick, next());
  };
  handle.t = setTimeout(tick, next());
  activeIntervals.push(handle);
  return handle;
}

function addInterval(callback, delay) {
  const id = setInterval(callback, delay);
  activeIntervals.push(id);
  return id;
}

// FLAT reconnect delay (no backoff). Set "auto-reconnect-delay" in settings.json.
// 120000 = 2 minutes
function getReconnectDelay() {
  return config.utils['auto-reconnect-delay'] || 120000;
}

function createBot() {
  if (isReconnecting) {
    console.log('[Bot] Already reconnecting, skipping...');
    return;
  }

  // Cleanup previous bot
  if (bot) {
    clearAllIntervals();
    try {
      bot.removeAllListeners();
      bot.end();
    } catch (e) {
      console.log('[Cleanup] Error ending previous bot:', e.message);
    }
    bot = null;
  }

  console.log(`[Bot] Creating bot instance...`);
  console.log(`[Bot] Connecting to ${config.server.ip}:${config.server.port}`);

  try {
    bot = mineflayer.createBot({
      username: config['bot-account'].username,
      password: config['bot-account'].password || undefined,
      auth: config['bot-account'].type,
      host: config.server.ip,
      port: config.server.port,
      version: config.server.version,
      hideErrors: false,
      checkTimeoutInterval: 120000
    });

    bot.loadPlugin(pathfinder);

    // Connection timeout - if no spawn in 60s, reconnect
    if (connectionTimeout) clearTimeout(connectionTimeout);
    connectionTimeout = setTimeout(() => {
      if (!botState.connected) {
        console.log('[Bot] Connection timeout - no spawn received');
        scheduleReconnect();
      }
    }, 60000);

    bot.once('spawn', () => {
      clearTimeout(connectionTimeout);
      botState.connected = true;
      botState.lastActivity = Date.now();
      botState.reconnectAttempts = 0;
      isReconnecting = false;

      console.log(`[Bot] [+] Successfully spawned on server!`);

      if (config.discord && config.discord.events.connect) {
        sendDiscordWebhook(`[+] **Connected** to \`${config.server.ip}\``, 0x4ade80);
      }

      const mcData = require('minecraft-data')(config.server.version);
      const defaultMove = new Movements(bot, mcData);

      // Keep the bot inside its room: never break or place blocks, no parkour
      defaultMove.canDig = false;
      defaultMove.allow1by1towers = false;
      defaultMove.allowParkour = false;
      defaultMove.allowSprinting = true; // needed to chase attackers

      initializeModules(bot, mcData, defaultMove);

      setTimeout(() => {
        if (bot && botState.connected) {
          bot.chat('/gamerule sendCommandFeedback false');
        }
      }, 3000);
    });

    // Handle disconnection
    bot.on('end', (reason) => {
      console.log(`[Bot] Disconnected: ${reason || 'Unknown reason'}`);
      botState.connected = false;
      botState.sleeping = false;
      botState.fighting = false;
      botState.busy = false;
      clearAllIntervals();
      if (connectionTimeout) clearTimeout(connectionTimeout);

      if (config.discord && config.discord.events.disconnect) {
        sendDiscordWebhook(`[-] **Disconnected**: ${reason || 'Unknown'}`, 0xf87171);
      }

      if (config.utils['auto-reconnect']) {
        scheduleReconnect();
      }
    });

    bot.on('kicked', (reason) => {
      console.log(
        '[KICK]',
        typeof reason === 'string' ? reason : JSON.stringify(reason, null, 2)
      );
    });

    bot.on('error', (err) => {
      console.log(`[Bot] Error: ${err.message}`);
      botState.errors.push({ type: 'error', message: err.message, time: Date.now() });
      // 'end' event handles the reconnect
    });

  } catch (err) {
    console.log(`[Bot] Failed to create bot: ${err.message}`);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
  }

  if (isReconnecting) {
    return;
  }

  isReconnecting = true;
  botState.reconnectAttempts++;

  const delay = getReconnectDelay();
  console.log(`[Bot] Reconnecting in ${delay / 1000}s (attempt #${botState.reconnectAttempts})`);

  reconnectTimeout = setTimeout(() => {
    isReconnecting = false;
    createBot();
  }, delay);
}

// ============================================================
// MODULE INITIALIZATION
// ============================================================
function initializeModules(bot, mcData, defaultMove) {
  console.log('[Modules] Initializing all modules...');

  // ---------- AUTO AUTH (only if enabled in settings.json) ----------
  const authCfg = config.utils['auto-auth'];
  if (authCfg && authCfg.enabled && authCfg.password) {
    let authDone = false;
    bot.on('messagestr', (msg) => {
      if (authDone) return;
      const message = msg.toLowerCase();

      if (message.includes('/register')) {
        authDone = true;
        bot.chat(`/register ${authCfg.password} ${authCfg.password}`);
        console.log('[Auth] Register sent');
      } else if (message.includes('/login')) {
        authDone = true;
        bot.chat(`/login ${authCfg.password}`);
        console.log('[Auth] Login sent');
      }
    });
  }

  // ---------- ROOM CENTER (from "area") ----------
  const center = AREA_CENTER;
  bot.pathfinder.setMovements(defaultMove);
  bot.pathfinder.setGoal(new GoalBlock(center.x, center.y, center.z));

  // Watchdog: if he ends up outside his box (and is not fighting/sleeping), walk back
  addInterval(() => {
    if (!bot || !botState.connected || !bot.entity) return;
    if (botState.fighting || botState.sleeping || botState.busy) return;
    if (!insideArea(bot.entity.position, 1.5)) {
      console.log('[Area] Outside his area, walking back');
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(new GoalBlock(center.x, center.y, center.z));
    }
  }, 3000);

  // ---------- ANTI-AFK ----------
  if (config.utils['anti-afk'].enabled) {
    addRandomLoop(() => {
      if (bot && botState.connected && !botState.sleeping) {
        bot.setControlState('jump', true);
        setTimeout(() => {
          if (bot) bot.setControlState('jump', false);
        }, 100 + Math.random() * 200);
        botState.lastActivity = Date.now();
      }
    }, 20000, 55000); // jump at random times, 20-55 seconds

    if (config.utils['anti-afk'].sneak) {
      bot.setControlState('sneak', true);
    }
  }

  // ---------- MOVEMENT MODULES ----------
  if (config.movement.enabled) {
    if (config.movement['circle-walk'].enabled) {
      startCircleWalk(bot, defaultMove, center);
    }
    if (config.movement['random-jump'].enabled) {
      startRandomJump(bot);
    }
    if (config.movement['look-around'].enabled) {
      startLookAround(bot);
    }
  }

  // ---------- CUSTOM MODULES ----------
  if (config.modules.avoidMobs) avoidMobs(bot);
  if (config.modules.combat) combatModule(bot, mcData);
  if (config.modules.beds) bedModule(bot, mcData, defaultMove, center);
  if (config.modules.chat) chatModule(bot);
  if (config.modules.revenge !== false) revengeModule(bot, defaultMove, center);

  // ---------- OPTIONAL CHAT MESSAGES ----------
  const cm = config.utils['chat-messages'];
  if (cm && cm.enabled && cm.messages && cm.messages.length > 0) {
    let i = 0;
    const send = () => {
      if (bot && botState.connected) {
        bot.chat(cm.messages[i % cm.messages.length]);
        i++;
      }
    };
    if (cm.repeat) {
      addInterval(send, Math.max(cm['repeat-delay'] || 60, 30) * 1000);
    } else {
      send();
    }
  }

  console.log('[Modules] All modules initialized!');
}

// ============================================================
// MOVEMENT HELPERS
// ============================================================
// Walks in small circles AROUND THE ROOM CENTER (like a dog).
function startCircleWalk(bot, defaultMove, center) {
  const maxRadius = config.movement['circle-walk'].radius;
  const speed = Math.max(config.movement['circle-walk'].speed, 1500);
  let angle = 0;

  addRandomLoop(() => {
    if (!bot || !botState.connected || !bot.entity) return;
    if (botState.sleeping || botState.fighting || botState.busy) return;

    // random radius + random angle step, sometimes walks the other way
    const radius = Math.max(1, maxRadius * (0.5 + Math.random() * 0.5));
    const dir = Math.random() < 0.2 ? -1 : 1;
    angle += dir * (Math.PI / 4 + (Math.random() - 0.5) * 0.8);

    const raw = {
      x: center.x + Math.cos(angle) * radius,
      z: center.z + Math.sin(angle) * radius
    };
    const pt = clampToArea(raw.x, raw.z); // never leaves his box
    bot.pathfinder.setMovements(defaultMove);
    bot.pathfinder.setGoal(new GoalBlock(Math.floor(pt.x), center.y, Math.floor(pt.z)));
    botState.lastActivity = Date.now();
  }, speed * 0.7, speed * 2);
}

function startRandomJump(bot) {
  const base = config.movement['random-jump'].interval;
  addRandomLoop(() => {
    if (!bot || !botState.connected || botState.sleeping || botState.fighting) return;
    bot.setControlState('jump', true);
    setTimeout(() => {
      if (bot) bot.setControlState('jump', false);
    }, 200 + Math.random() * 200);
    botState.lastActivity = Date.now();
  }, base * 0.5, base * 2.5);
}

function startLookAround(bot) {
  const base = config.movement['look-around'].interval;
  addRandomLoop(() => {
    if (!bot || !botState.connected || botState.sleeping) return;
    const yaw = Math.random() * Math.PI * 2;
    const pitch = (Math.random() - 0.5) * Math.PI / 4;
    bot.look(yaw, pitch, false); // false = smooth turn, not an instant snap
    botState.lastActivity = Date.now();
  }, base * 0.4, base * 2.5);
}

// ============================================================
// CUSTOM MODULES
// ============================================================

// Avoid mobs/players
function avoidMobs(bot) {
  const safeDistance = 5;
  addInterval(() => {
    if (!bot || !botState.connected) return;
    try {
      const entities = Object.values(bot.entities).filter(e =>
        e.type === 'mob' || (e.type === 'player' && e.username !== bot.username)
      );
      for (const e of entities) {
        if (!e.position) continue;
        const distance = bot.entity.position.distanceTo(e.position);
        if (distance < safeDistance) {
          bot.setControlState('back', true);
          setTimeout(() => {
            if (bot) bot.setControlState('back', false);
          }, 500);
          break;
        }
      }
    } catch (e) {
      console.log('[AvoidMobs] Error:', e.message);
    }
  }, 2000);
}

// Combat module
function combatModule(bot, mcData) {
  addInterval(() => {
    if (!bot || !botState.connected) return;
    try {
      if (config.combat['attack-mobs']) {
        const mobs = Object.values(bot.entities).filter(e =>
          e.type === 'mob' && e.position &&
          bot.entity.position.distanceTo(e.position) < 4
        );
        if (mobs.length > 0) {
          bot.attack(mobs[0]);
        }
      }
    } catch (e) {
      console.log('[Combat] Error:', e.message);
    }
  }, 1500);

  bot.on('health', () => {
    if (!config.combat['auto-eat']) return;
    try {
      if (bot.food < 14) {
        const food = bot.inventory.items().find(i => {
          const itemData = mcData.itemsByName[i.name];
          return itemData && itemData.food;
        });
        if (food) {
          bot.equip(food, 'hand')
            .then(() => bot.consume())
            .catch(e => console.log('[AutoEat] Error:', e.message));
        }
      }
    } catch (e) {
      console.log('[AutoEat] Error:', e.message);
    }
  });
}

// Bed module: at night he walks to a nearby bed and sleeps in it
function bedModule(bot, mcData, defaultMove, center) {
  bot.on('sleep', () => {
    botState.sleeping = true;
    console.log('[Bed] Sleeping...');
  });

  bot.on('wake', () => {
    botState.sleeping = false;
    console.log('[Bed] Woke up');
    if (!botState.fighting) {
      try {
        bot.pathfinder.setMovements(defaultMove);
        bot.pathfinder.setGoal(new GoalBlock(center.x, center.y, center.z));
      } catch (e) {}
    }
  });

  addInterval(async () => {
    if (!bot || !botState.connected || botState.busy) return;
    if (!config.beds['place-night']) return;
    if (botState.fighting || bot.isSleeping) return;

    try {
      const t = bot.time.timeOfDay;
      const isNight = t >= 12500 && t <= 23500;
      if (!isNight) return;

      const bedBlock = bot.findBlock({
        matching: block => block.name.includes('bed'),
        maxDistance: 16
      });
      if (!bedBlock) return;

      botState.busy = true;

      // walk next to the bed first (max 15 seconds)
      if (bot.entity.position.distanceTo(bedBlock.position) > 2.5) {
        bot.pathfinder.setMovements(defaultMove);
        await Promise.race([
          bot.pathfinder.goto(new GoalNear(bedBlock.position.x, bedBlock.position.y, bedBlock.position.z, 2)),
          new Promise((_, reject) => setTimeout(() => reject(new Error('walk timeout')), 15000))
        ]);
      }

      await bot.sleep(bedBlock);
    } catch (e) {
      console.log('[Bed] Could not sleep:', e.message);
      try { bot.pathfinder.setGoal(null); } catch (err) {}
    } finally {
      botState.busy = false;
    }
  }, 5000);
}

// Fight module
// 1) If a player hits him: he wakes up, follows them and hits 2 times, then stops.
// 2) If a hostile monster comes within 10 blocks: he kills it.
// After either fight he walks back to the spot where he first noticed it.
// Works in creative too (creative players take no damage, so we detect the
// attacker by their arm swing while they are close and facing the bot).
function revengeModule(bot, defaultMove, center) {
  const HIT_REACH = 3.2;          // distance where he starts hitting
  const NOTICE_REACH = 4.5;       // distance where a swing counts as an attack
  const MAX_HITS = 2;             // hits on a player, then he stops
  const COOLDOWN = 10000;         // after a fight he ignores that player for 10s
  const GIVE_UP_TIME = 15000;     // gives up on a player after this long
  const MAX_CHASE = 40;           // gives up if the player gets this far away
  const MONSTER_RANGE = 10;       // kills monsters within this many blocks
  const ignore = (config.combat && config.combat['revenge-ignore']) || []; // safe names
  const huntMonsters = !(config.combat && config.combat['hunt-monsters'] === false);

  const hostileNames = new Set([
    'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'wither_skeleton',
    'creeper', 'spider', 'cave_spider', 'witch', 'slime', 'magma_cube', 'phantom',
    'pillager', 'vindicator', 'evoker', 'ravager', 'vex', 'silverfish', 'endermite',
    'blaze', 'ghast', 'guardian', 'elder_guardian', 'hoglin', 'zoglin', 'piglin_brute',
    'shulker', 'bogged', 'breeze'
  ]);
  const neutralNames = new Set(['enderman', 'zombified_piglin', 'piglin']);

  let mode = null;                // 'player' | 'monster' | null
  let target = null;
  let until = 0;
  let hits = 0;
  let lastHit = 0;
  let chasing = false;
  let tickBusy = false;
  let origin = null;              // where he was when he noticed the fight
  const cooldowns = {};           // player name -> time until he ignores them

  function isHostile(e) {
    if (!e || !e.position || e === bot.entity) return false;
    const name = (e.name || '').toLowerCase();
    if (neutralNames.has(name)) return false;
    return hostileNames.has(name) || e.type === 'hostile';
  }

  function pickMonster() {
    if (!bot.entity) return null;
    const list = Object.values(bot.entities)
      .filter(e => isHostile(e) && e.position.distanceTo(bot.entity.position) <= MONSTER_RANGE)
      .sort((a, b) =>
        a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
    return list.length > 0 ? list[0] : null;
  }

  function rememberOrigin() {
    if (origin || !bot.entity) return;
    const p = bot.entity.position;
    origin = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
  }

  function startFight(newMode, entity) {
    rememberOrigin();
    mode = newMode;
    target = entity;
    chasing = false;
    hits = 0;
    until = Date.now() + (newMode === 'player' ? GIVE_UP_TIME : 30000);
    botState.fighting = true;
    console.log(`[Fight] ${newMode === 'player' ? 'Fighting player' : 'Killing monster'}: ${entity.username || entity.name}`);
    if (bot.isSleeping && newMode === 'player') bot.wake().catch(() => {});
  }

  function stopFighting() {
    if (mode === 'player' && target && target.username) {
      cooldowns[target.username] = Date.now() + COOLDOWN; // no instant restart
    }
    mode = null;
    target = null;
    chasing = false;
    hits = 0;
    botState.fighting = false;
    try {
      bot.setControlState('jump', false);
      bot.pathfinder.setMovements(defaultMove);
      const home = (origin && insideArea(origin, 0)) ? origin : center; // always ends inside his box
      bot.pathfinder.setGoal(new GoalBlock(home.x, home.y, home.z)); // walk back
    } catch (e) {}
    console.log('[Fight] Done, going back to where it started');
    origin = null;
  }

  function onPlayerAttack(entity) {
    if (!entity || entity.type !== 'player' || entity.username === bot.username) return;
    if (ignore.includes(entity.username)) return;
    if (cooldowns[entity.username] && Date.now() < cooldowns[entity.username]) return;
    if (mode === 'player' && target && target.id === entity.id) {
      until = Date.now() + GIVE_UP_TIME; // same player hits again, keep going
      return;
    }
    startFight('player', entity);
  }

  // Someone swings an arm near the bot while looking at it
  bot.on('entitySwingArm', (entity) => {
    try {
      if (!entity || entity.type !== 'player' || entity.username === bot.username) return;
      if (!entity.position || !bot.entity) return;
      if (entity.position.distanceTo(bot.entity.position) > NOTICE_REACH) return;

      const dx = bot.entity.position.x - entity.position.x;
      const dz = bot.entity.position.z - entity.position.z;
      const len = Math.sqrt(dx * dx + dz * dz) || 1;
      const lookX = -Math.sin(entity.yaw);
      const lookZ = -Math.cos(entity.yaw);
      const dot = (dx / len) * lookX + (dz / len) * lookZ;
      if (dot > 0.6) onPlayerAttack(entity);
    } catch (e) {
      console.log('[Fight] Error:', e.message);
    }
  });

  // Fallback: if the bot is ever in survival and actually gets hurt
  bot.on('entityHurt', (entity) => {
    try {
      if (entity !== bot.entity) return;
      const near = Object.values(bot.entities)
        .filter(e => e.type === 'player' && e.username !== bot.username && e.position &&
          e.position.distanceTo(bot.entity.position) < NOTICE_REACH + 1)
        .sort((a, b) =>
          a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
      if (near.length > 0) onPlayerAttack(near[0]);
    } catch (e) {
      console.log('[Fight] Error:', e.message);
    }
  });

  // Look for monsters every second
  if (huntMonsters) {
    addInterval(() => {
      if (!bot || !botState.connected || !bot.entity) return;
      if (target || botState.busy || bot.isSleeping) return;
      const monster = pickMonster();
      if (monster) startFight('monster', monster);
    }, 1000);
  }

  // Fight loop
  addInterval(async () => {
    if (!bot || !botState.connected || !target || tickBusy) return;
    tickBusy = true;
    try {
      const live = bot.entities[target.id];
      const timeUp = Date.now() > until;

      // target gone (dead / left)
      if (!live || !bot.entity) {
        if (mode === 'monster') {
          const next = pickMonster();
          if (next) { startFight('monster', next); return; }
        }
        stopFighting();
        return;
      }

      target = live;
      const dist = target.position.distanceTo(bot.entity.position);

      if (mode === 'player' && (timeUp || dist > MAX_CHASE)) {
        stopFighting();
        return;
      }
      if (mode === 'monster' && (timeUp || dist > MONSTER_RANGE + 6)) {
        const next = pickMonster();
        if (next && next.id !== target.id) { startFight('monster', next); return; }
        stopFighting();
        return;
      }

      // run after the target
      if (!chasing) {
        chasing = true;
        bot.pathfinder.setMovements(defaultMove);
        bot.pathfinder.setGoal(new GoalFollow(target, 1.2), true); // FOLLOW the target
      }

      // in reach: look at it and hit like a real player
      if (dist <= HIT_REACH) {
        await bot.lookAt(target.position.offset(0, (target.height || 1.6) * 0.9, 0), true);

        const now = Date.now();
        if (now - lastHit >= 520 + Math.random() * 180) {
          // jump before some hits (critical hit)
          if (bot.entity.onGround && Math.random() < 0.5) {
            bot.setControlState('jump', true);
            setTimeout(() => { if (bot) bot.setControlState('jump', false); }, 120);
          }
          bot.attack(target);
          lastHit = now;

          // players: only MAX_HITS hits, then stop
          if (mode === 'player') {
            hits++;
            if (hits >= MAX_HITS) stopFighting();
          }
        }
      }
    } catch (e) {
      console.log('[Fight] Error:', e.message);
    } finally {
      tickBusy = false;
    }
  }, 100);
}

// Chat module
function chatModule(bot) {
  bot.on('chat', (username, message) => {
    if (!bot || username === bot.username) return;

    try {
      if (config.chat.respond) {
        const lowerMsg = message.toLowerCase();
        if (lowerMsg.includes('hello') || lowerMsg.includes('hi')) {
          bot.chat(`Hello, ${username}!`);
        }
        if (message.startsWith('!tp ') && config.chat.respond) {
          const target = message.split(' ')[1];
          if (target) bot.chat(`/tp ${target}`);
        }
      }
    } catch (e) {
      console.log('[Chat] Error:', e.message);
    }
  });
}

// ============================================================
// CONSOLE COMMANDS
// ============================================================
const readline = require('readline');
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false
});

rl.on('line', (line) => {
  if (!bot || !botState.connected) {
    console.log('[Console] Bot not connected');
    return;
  }

  const trimmed = line.trim();
  if (trimmed.startsWith('say ')) {
    bot.chat(trimmed.slice(4));
  } else if (trimmed.startsWith('cmd ')) {
    bot.chat('/' + trimmed.slice(4));
  } else if (trimmed === 'status') {
    console.log(`Connected: ${botState.connected}, Uptime: ${formatUptime(Math.floor((Date.now() - botState.startTime) / 1000))}`);
  } else if (trimmed === 'reconnect') {
    console.log('[Console] Manual reconnect requested');
    bot.end();
  } else {
    bot.chat(trimmed);
  }
});

// ============================================================
// DISCORD WEBHOOK INTEGRATION
// ============================================================
function sendDiscordWebhook(content, color = 0x0099ff) {
  if (!config.discord || !config.discord.enabled || !config.discord.webhookUrl || config.discord.webhookUrl.includes('YOUR_DISCORD')) return;

  const protocol = config.discord.webhookUrl.startsWith('https') ? https : http;
  const urlParts = new URL(config.discord.webhookUrl);

  const payload = JSON.stringify({
    username: config.name,
    embeds: [{
      description: content,
      color: color,
      timestamp: new Date().toISOString(),
      footer: { text: 'Slobos AFK Bot' }
    }]
  });

  const options = {
    hostname: urlParts.hostname,
    port: 443,
    path: urlParts.pathname + urlParts.search,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload)
    }
  };

  const req = protocol.request(options, () => {});

  req.on('error', (e) => {
    console.log(`[Discord] Error sending webhook: ${e.message}`);
  });

  req.write(payload);
  req.end();
}

// ============================================================
// CRASH RECOVERY
// ============================================================
process.on('uncaughtException', (err) => {
  console.log(`[FATAL] Uncaught Exception: ${err.message}`);
  botState.errors.push({ type: 'uncaught', message: err.message, time: Date.now() });

  if (config.utils['auto-reconnect']) {
    clearAllIntervals();
    setTimeout(() => {
      scheduleReconnect();
    }, 1000);
  }
});

process.on('unhandledRejection', (reason) => {
  console.log(`[FATAL] Unhandled Rejection: ${reason}`);
  botState.errors.push({ type: 'rejection', message: String(reason), time: Date.now() });
});

process.on('SIGTERM', () => {
  console.log('[System] SIGTERM received. Exiting...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[System] Manual stop requested. Exiting...');
  process.exit(0);
});

// ============================================================
// START THE BOT
// ============================================================
console.log('='.repeat(50));
console.log('  Minecraft AFK Bot v2.4 - Room Mode');
console.log('='.repeat(50));
console.log(`Server: ${config.server.ip}:${config.server.port}`);
console.log(`Version: ${config.server.version}`);
console.log(`Auto-Reconnect: ${config.utils['auto-reconnect'] ? 'Enabled' : 'Disabled'}`);
console.log('='.repeat(50));

createBot();
