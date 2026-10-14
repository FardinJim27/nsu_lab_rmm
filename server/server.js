'use strict';
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const cors = require('cors');
const http = require('http');
const WebSocket = require('ws');

const path = require('path');
const fs = require('fs');

// Detect if running inside a pkg executable snapshot
const isPkg = typeof process.pkg !== 'undefined';
const basePath = isPkg ? process.cwd() : path.join(__dirname, '..');

// Load .env from the execution directory (for packaged app) or source directories
require('dotenv').config({ path: path.join(basePath, '.env') });
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const db = require('./db');
const notifier = require('./notifier');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// ─── Middleware ──────────────────────────────────────────────────────────────

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'rmm-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 8 * 60 * 60 * 1000 }, // 8 hours
}));

// Serve agent scripts with dynamic server URL configured
function sendAgentScript(req, res) {
  const agentPath = path.join(__dirname, '..', 'agent', 'agent.ps1');
  fs.readFile(agentPath, 'utf8', (err, script) => {
    if (err) return res.status(500).send('# Error loading agent script');
    const proto = req.headers['x-forwarded-proto'] || (req.connection && req.connection.encrypted ? 'https' : 'http');
    const fallbackHost = `${process.env.HOST_IP || '10.102.11.213'}:${PORT}`;
    const host = req.headers['x-forwarded-host'] || req.headers.host || fallbackHost;
    const autoServerUrl = req.query.server_url || `${proto}://${host}`;
    const customized = script.replace(
      /\$SERVER_URL\s*=\s*["'][^"']+["']/,
      `$SERVER_URL         = "${autoServerUrl}"`
    );
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="agent.ps1"');
    res.send(customized);
  });
}

function sendUninstallScript(req, res) {
  const uninstallPath = path.join(__dirname, '..', 'agent', 'uninstall.ps1');
  fs.readFile(uninstallPath, 'utf8', (err, script) => {
    if (err) return res.status(500).send('# Error loading uninstall script');
    const proto = req.headers['x-forwarded-proto'] || (req.connection && req.connection.encrypted ? 'https' : 'http');
    const fallbackHost = `${process.env.HOST_IP || '10.102.11.213'}:${PORT}`;
    const host = req.headers['x-forwarded-host'] || req.headers.host || fallbackHost;
    const autoServerUrl = req.query.server_url || `${proto}://${host}`;
    const customized = script.replace(
      /# SERVER_URL_PLACEHOLDER/,
      `$SERVER_URL = "${autoServerUrl}"`
    );
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="uninstall.ps1"');
    res.send(customized);
  });
}

app.get('/agent.ps1', sendAgentScript);
app.get('/agent/agent.ps1', sendAgentScript);
app.get('/agent/uninstall.ps1', sendUninstallScript);

// Serve dashboard static files
app.use('/', express.static(path.join(__dirname, '..', 'dashboard')));
app.use('/dashboard', express.static(path.join(__dirname, '..', 'dashboard')));
app.use('/agent', express.static(path.join(__dirname, '..', 'agent')));

// ─── WebSocket ───────────────────────────────────────────────────────────────

const wsClients = new Set();

wss.on('connection', (ws) => {
  wsClients.add(ws);
  console.log(`🔌 Dashboard client connected (${wsClients.size} total)`);

  // Send initial summary and room stats
  ws.send(JSON.stringify({ type: 'summary', data: db.getStatusSummary() }));
  ws.send(JSON.stringify({ type: 'room_stats', data: db.getRoomStats() }));

  ws.on('close', () => {
    wsClients.delete(ws);
    console.log(`🔌 Client disconnected (${wsClients.size} remaining)`);
  });

  ws.on('error', () => wsClients.delete(ws));
});

function broadcast(message) {
  const payload = JSON.stringify(message);
  for (const ws of wsClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

// ─── Auth Middleware ─────────────────────────────────────────────────────────

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ─── Auth Routes ─────────────────────────────────────────────────────────────

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const adminUser = process.env.ADMIN_USERNAME || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';

  if (username === adminUser && password === adminPass) {
    req.session.authenticated = true;
    req.session.username = username;
    res.json({ success: true, username });
  } else {
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (req.session?.authenticated) {
    res.json({ authenticated: true, username: req.session.username });
  } else {
    res.json({ authenticated: false });
  }
});

// ─── PC Routes ───────────────────────────────────────────────────────────────

// GET /api/pcs — paginated list with filtering
app.get('/api/pcs', (req, res) => {
  let { status = '', room = '', series = '', search = '', page = 1, limit = 50 } = req.query;
  if (series === 'pseudo_online') { status = 'online'; series = ''; }
  if (series === 'pseudo_offline') { status = 'offline'; series = ''; }
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(200, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  const pcs = db.getPcsPaginated({ status, room, series, search, limit: limitNum, offset });
  const total = db.countPcs({ status, room, series, search });
  const summary = db.getStatusSummary();

  res.json({
    pcs,
    pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
    summary,
  });
});

// GET /api/pcs/:id — single PC with events
app.get('/api/pcs/:id', (req, res) => {
  const pc = db.getPcById(parseInt(req.params.id));
  if (!pc) return res.status(404).json({ error: 'PC not found' });
  const events = db.getEvents(pc.id, 100);
  res.json({ pc, events });
});

// PATCH /api/pcs/:id — update PC metadata
app.patch('/api/pcs/:id', requireAuth, (req, res) => {
  const { lab_room, series, notes } = req.body;
  db.updatePcMeta(parseInt(req.params.id), lab_room, series, notes || '');
  const pc = db.getPcById(parseInt(req.params.id));
  res.json({ pc });
});

// DELETE /api/pcs/:id
app.delete('/api/pcs/:id', requireAuth, (req, res) => {
  db.deletePc(parseInt(req.params.id));
  res.json({ success: true });
});

// GET /api/meta/rooms
app.get('/api/meta/rooms', (req, res) => {
  res.json(db.getDistinctRooms());
});

// GET /api/stats/rooms
app.get('/api/stats/rooms', (req, res) => {
  res.json(db.getRoomStats());
});

// GET /api/meta/series
app.get('/api/meta/series', (req, res) => {
  res.json(db.getDistinctSeries());
});

// GET /api/summary
app.get('/api/summary', (req, res) => {
  res.json(db.getStatusSummary());
});

// POST /api/admin/remap-rooms — re-applies the IP→room map to ALL existing PCs.
// Run once after updating the IP map to retroactively fix room/series assignments.
app.post('/api/admin/remap-rooms', requireAuth, (req, res) => {
  const ipRoomMap = [
    // 10.100.5.x → 5 Series (LIB604–LIB608)
    { oct3: 5, min: 11, max: 55, room: 'LIB604', series: '5 Series' },
    { oct3: 5, min: 56, max: 100, room: 'LIB605', series: '5 Series' },
    { oct3: 5, min: 101, max: 145, room: 'LIB606', series: '5 Series' },
    { oct3: 5, min: 146, max: 191, room: 'LIB607', series: '5 Series' },
    { oct3: 5, min: 192, max: 236, room: 'LIB608', series: '5 Series' },
    // 10.100.6.x → 6 Series (GCC & LIB601)
    { oct3: 6, min: 108, max: 123, room: 'GCC-A', series: '6 Series' },
    { oct3: 6, min: 124, max: 139, room: 'GCC-B', series: '6 Series' },
    { oct3: 6, min: 140, max: 155, room: 'GCC-C', series: '6 Series' },
    { oct3: 6, min: 156, max: 171, room: 'GCC-D', series: '6 Series' },
    { oct3: 6, min: 172, max: 187, room: 'GCC-E', series: '6 Series' },
    { oct3: 6, min: 211, max: 255, room: 'LIB601', series: '6 Series' },
    // 10.100.15.x → 15 Series (NTR rooms)
    { oct3: 15, min: 11, max: 55, room: 'NTR301', series: '15 Series' },
    { oct3: 15, min: 58, max: 102, room: 'NTR302', series: '15 Series' },
    { oct3: 15, min: 105, max: 145, room: 'NTR201', series: '15 Series' },
    { oct3: 15, min: 152, max: 192, room: 'NTR202', series: '15 Series' },
    // 10.100.16.x → 16 Series (LIB602/603/609/610/611)
    { oct3: 16, min: 11, max: 55, room: 'LIB609', series: '16 Series' },
    { oct3: 16, min: 56, max: 100, room: 'LIB610', series: '16 Series' },
    { oct3: 16, min: 101, max: 142, room: 'LIB602', series: '16 Series' },
    { oct3: 16, min: 146, max: 191, room: 'LIB611', series: '16 Series' },
    { oct3: 16, min: 192, max: 233, room: 'LIB603', series: '16 Series' },
  ];

  const allPcs = db.getAllPcsRaw();
  let updated = 0;

  for (const pc of allPcs) {
    const ip = pc.ip_address || '';
    const parts = ip.split('.');
    if (parts.length !== 4) continue;
    const oct3 = parseInt(parts[2]);
    const oct4 = parseInt(parts[3]);
    const match = ipRoomMap.find(r => r.oct3 === oct3 && oct4 >= r.min && oct4 <= r.max);
    const newRoom = match ? match.room : 'OTHERS';
    const newSeries = match ? match.series : 'Other Series';

    if (pc.lab_room !== newRoom || pc.series !== newSeries) {
      db.updatePcMeta(pc.id, newRoom, newSeries, pc.notes || '');
      const refreshed = db.getPcById(pc.id);
      if (refreshed) broadcast({ type: 'pc_update', data: refreshed });
      updated++;
      console.log(`[Remap] ${pc.hostname} (${ip}): ${pc.lab_room} → ${newRoom} | ${pc.series} → ${newSeries}`);
    }
  }

  broadcast({ type: 'summary', data: db.getStatusSummary() });
  broadcast({ type: 'room_stats', data: db.getRoomStats() });
  console.log(`[Remap] Complete — ${updated} of ${allPcs.length} PCs updated.`);
  res.json({ success: true, updated, total: allPcs.length });
});

// POST /api/uninstall — removes the PC from the database when agent is uninstalled
app.post('/api/uninstall', (req, res) => {
  const { hostname } = req.body;
  if (!hostname) return res.status(400).json({ error: 'hostname required' });
  const pc = db.getPcByHostname(hostname);
  if (pc) {
    db.deletePc(pc.id);
    notifier.broadcast({ type: 'PC_DELETED', pc_id: pc.id });
    console.log(`[Uninstall] PC removed from database: ${hostname}`);
  }
  res.json({ success: true });
});

// ─── Heartbeat Route (from PC Agents) ────────────────────────────────────────

app.post('/api/heartbeat', async (req, res) => {
  let {
    hostname, ip_address, mac_address, os_version,
    lab_room, series,
    cpu_percent, cpu_model,
    ram_used_mb, ram_total_mb,
    disk_used_gb, disk_total_gb, uptime_seconds,
    manufacturer, model, logged_user,
    event_type, // optional: 'heartbeat' | 'shutdown' | 'restart' | 'online' | 'startup' | 'ip_update'
  } = req.body;

  if (Array.isArray(ip_address)) ip_address = ip_address[0];
  if (typeof ip_address !== 'string') ip_address = String(ip_address || '');
  if (ip_address === 'true' || ip_address === 'false') ip_address = '';
  if (mac_address === 'true' || mac_address === true) mac_address = '';

  // Fallback: If agent didn't detect IP or sent loopback, auto-detect incoming connection IP
  if (!ip_address || ip_address === '127.0.0.1' || ip_address === '::1' || ip_address === 'localhost') {
    const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '';
    const cleanIp = rawIp.split(',')[0].trim().replace(/^.*:/, '');
    if (cleanIp && cleanIp !== '1' && cleanIp !== '127.0.0.1' && cleanIp !== 'localhost') {
      ip_address = cleanIp;
    }
  }

  // ─── Automated IP-based Lab Room Assignment ───────────────────────────────
  // Maps 10.100.X.Y → specific room based on 3rd and 4th octets
  if (!lab_room || lab_room === 'Auto' || lab_room === 'Unknown') {
    if (ip_address) {
      const ipParts = ip_address.split('.');
      if (ipParts.length === 4) {
        const oct3 = parseInt(ipParts[2]);
        const oct4 = parseInt(ipParts[3]);

        const ipRoomMap = [
          // 10.100.5.x → 5 Series (LIB604–LIB608)
          { oct3: 5, min: 11, max: 55, room: 'LIB604', series: '5 Series' },
          { oct3: 5, min: 56, max: 100, room: 'LIB605', series: '5 Series' },
          { oct3: 5, min: 101, max: 145, room: 'LIB606', series: '5 Series' },
          { oct3: 5, min: 146, max: 191, room: 'LIB607', series: '5 Series' },
          { oct3: 5, min: 192, max: 236, room: 'LIB608', series: '5 Series' },
          // 10.100.6.x → 6 Series (GCC & LIB601)
          { oct3: 6, min: 108, max: 123, room: 'GCC-A', series: '6 Series' },
          { oct3: 6, min: 124, max: 139, room: 'GCC-B', series: '6 Series' },
          { oct3: 6, min: 140, max: 155, room: 'GCC-C', series: '6 Series' },
          { oct3: 6, min: 156, max: 171, room: 'GCC-D', series: '6 Series' },
          { oct3: 6, min: 172, max: 187, room: 'GCC-E', series: '6 Series' },
          { oct3: 6, min: 211, max: 255, room: 'LIB601', series: '6 Series' },
          // 10.100.15.x → 15 Series (NTR rooms)
          { oct3: 15, min: 11, max: 55, room: 'NTR301', series: '15 Series' },
          { oct3: 15, min: 58, max: 102, room: 'NTR302', series: '15 Series' },
          { oct3: 15, min: 105, max: 145, room: 'NTR201', series: '15 Series' },
          { oct3: 15, min: 152, max: 192, room: 'NTR202', series: '15 Series' },
          // 10.100.16.x → 16 Series (LIB602/603/609/610/611)
          { oct3: 16, min: 11, max: 55, room: 'LIB609', series: '16 Series' },
          { oct3: 16, min: 56, max: 100, room: 'LIB610', series: '16 Series' },
          { oct3: 16, min: 101, max: 142, room: 'LIB602', series: '16 Series' },
          { oct3: 16, min: 146, max: 191, room: 'LIB611', series: '16 Series' },
          { oct3: 16, min: 192, max: 233, room: 'LIB603', series: '16 Series' },
        ];

        const match = ipRoomMap.find(r => r.oct3 === oct3 && oct4 >= r.min && oct4 <= r.max);
        if (match) {
          lab_room = match.room;
          series = match.series;
        } else {
          lab_room = 'OTHERS';
          series = 'Other Series';
        }
      } else {
        lab_room = 'OTHERS';
        series = 'Other Series';
      }
    } else {
      lab_room = 'OTHERS';
      series = 'Other Series';
    }
  }

  if (!hostname) return res.status(400).json({ error: 'hostname required' });

  const evType = (event_type || 'heartbeat').toLowerCase();
  const prevPc = db.getPcByHostname(hostname);
  const wasOffline = prevPc && (prevPc.status === 'offline' || prevPc.status === 'restarting');
  const oldIp = prevPc?.ip_address || '';
  const oldRoom = prevPc?.lab_room || '';
  const ipChanged = oldIp && ip_address && (oldIp !== ip_address);

  // Upsert PC record with updated IP, MAC, metrics, and room
  const pc = db.upsertPc({
    hostname,
    ip_address: ip_address || (prevPc?.ip_address) || '',
    mac_address: mac_address || (prevPc?.mac_address) || '',
    os_version: os_version || (prevPc?.os_version) || '',
    lab_room: lab_room || (prevPc?.lab_room) || 'Unknown',
    series: series || (prevPc?.series) || 'Unknown',
    cpu_percent: parseFloat(cpu_percent) || 0,
    cpu_model: cpu_model || (prevPc?.cpu_model) || '',
    ram_used_mb: parseInt(ram_used_mb) || 0,
    ram_total_mb: parseInt(ram_total_mb) || 0,
    disk_used_gb: parseFloat(disk_used_gb) || 0,
    disk_total_gb: parseFloat(disk_total_gb) || 0,
    uptime_seconds: parseInt(uptime_seconds) || 0,
    manufacturer: manufacturer || (prevPc?.manufacturer) || '',
    model: model || (prevPc?.model) || '',
    logged_user: logged_user !== undefined ? logged_user : (prevPc?.logged_user || ''),
  });

  // If assigned IP changed, notify dashboard and record event
  if (ipChanged) {
    const alert = db.addAlert(pc.id, hostname, 'ip_change', 'info',
      `${hostname} assigned IP updated: ${oldIp} → ${ip_address} (${lab_room || pc.lab_room})`);
    db.addEvent(pc.id, hostname, 'ip_change', `Assigned IP updated from ${oldIp} to ${ip_address}`);
    broadcast({ type: 'alert', data: alert });
  }

  // Handle event types
  const settings = db.getAllSettings();
  const cpuThreshold = parseFloat(settings.cpu_alert_percent || 90);
  const diskThreshold = parseFloat(settings.disk_alert_percent || 95);

  if (evType === 'shutdown') {
    db.updateStatus(hostname, 'offline');
    const alert = db.addAlert(pc.id, hostname, 'shutdown', 'warning', `${hostname} was shut down`);
    db.addEvent(pc.id, hostname, 'shutdown', 'PC was shut down');
    broadcast({ type: 'alert', data: alert });
    broadcast({ type: 'pc_update', data: { ...pc, status: 'offline' } });
    notifier.notifyShutdown(pc).catch(console.error);
    notifier.sendSms(`🔴 SHUTDOWN: ${hostname} (${lab_room || pc.lab_room})`).catch(console.error);

  } else if (evType === 'restart') {
    db.updateStatus(hostname, 'restarting');
    const alert = db.addAlert(pc.id, hostname, 'restart', 'info', `${hostname} is restarting`);
    db.addEvent(pc.id, hostname, 'restart', 'PC is restarting');
    broadcast({ type: 'alert', data: alert });
    broadcast({ type: 'pc_update', data: { ...pc, status: 'restarting' } });
    notifier.notifyRestart(pc).catch(console.error);

  } else if (evType === 'online' || evType === 'startup') {
    db.updateStatus(hostname, 'online');
    const alert = db.addAlert(pc.id, hostname, 'online', 'info', `${hostname} is online (assigned IP: ${ip_address || 'unknown'})`);
    db.addEvent(pc.id, hostname, 'online', `PC powered on / agent started with IP ${ip_address || 'unknown'}`);
    broadcast({ type: 'alert', data: alert });
    notifier.sendSms(`🟢 ONLINE: ${hostname} (${lab_room || pc.lab_room}) [${ip_address || ''}] is online`).catch(console.error);

  } else if (evType === 'ip_update') {
    db.updateStatus(hostname, 'online');
    db.addEvent(pc.id, hostname, 'ip_update', `IP address updated to ${ip_address}`);

  } else {
    // Regular heartbeat
    db.updateStatus(hostname, 'online');
    db.addEvent(pc.id, hostname, 'heartbeat', 'Heartbeat received',
      { cpu: cpu_percent, ram: ram_used_mb, disk: disk_used_gb, ip: ip_address });

    // Came back online after being offline
    if (wasOffline) {
      const alert = db.addAlert(pc.id, hostname, 'online', 'info', `${hostname} is back online [${ip_address || ''}]`);
      db.addEvent(pc.id, hostname, 'online', `PC reconnected / back online with IP ${ip_address || 'unknown'}`);
      broadcast({ type: 'alert', data: alert });
    }

    // CPU threshold check
    if (parseFloat(cpu_percent) >= cpuThreshold) {
      const alert = db.addAlert(pc.id, hostname, 'cpu', 'warning',
        `CPU usage at ${cpu_percent}% on ${hostname}`);
      broadcast({ type: 'alert', data: alert });
      notifier.notifyHighCpu(pc).catch(console.error);
    }

    // Disk threshold check
    if (disk_total_gb > 0) {
      const diskPct = (disk_used_gb / disk_total_gb) * 100;
      if (diskPct >= diskThreshold) {
        const alert = db.addAlert(pc.id, hostname, 'disk', 'warning',
          `Disk at ${Math.round(diskPct)}% on ${hostname}`);
        broadcast({ type: 'alert', data: alert });
        notifier.notifyHighDisk(pc).catch(console.error);
      }
    }
  }

  // Broadcast updated PC, summary, and room stats to all dashboard clients
  const updatedPc = db.getPcByHostname(hostname);
  broadcast({ type: 'pc_update', data: updatedPc });
  broadcast({ type: 'summary', data: db.getStatusSummary() });
  broadcast({ type: 'room_stats', data: db.getRoomStats() });
  broadcast({ type: 'unack_count', data: db.countUnackAlerts() });

  res.json({ success: true, pc_id: pc.id });
});

// ─── Alert Routes ────────────────────────────────────────────────────────────

app.get('/api/alerts', (req, res) => {
  const { page = 1, limit = 100 } = req.query;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(500, parseInt(limit));
  const offset = (pageNum - 1) * limitNum;

  const alerts = db.getAlerts({ limit: limitNum, offset });
  const total = db.countAlerts();
  const unack = db.countUnackAlerts();

  res.json({ alerts, total, unack, page: pageNum });
});

app.post('/api/alerts/acknowledge-all', requireAuth, (req, res) => {
  db.acknowledgeAll();
  broadcast({ type: 'unack_count', data: 0 });
  res.json({ success: true });
});

app.post('/api/alerts/:id/acknowledge', requireAuth, (req, res) => {
  db.acknowledgeAlert(parseInt(req.params.id));
  broadcast({ type: 'unack_count', data: db.countUnackAlerts() });
  res.json({ success: true });
});

// ─── Settings Routes ─────────────────────────────────────────────────────────

app.get('/api/settings', requireAuth, (req, res) => {
  const settings = db.getAllSettings();
  // Mask password
  if (settings.smtp_pass) settings.smtp_pass = '••••••••';
  res.json(settings);
});

app.post('/api/settings', requireAuth, (req, res) => {
  const allowed = [
    'email_enabled', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass',
    'email_from', 'email_to', 'sms_enabled',
    'offline_threshold', 'cpu_alert_percent', 'ram_alert_percent', 'disk_alert_percent',
  ];
  for (const [key, value] of Object.entries(req.body)) {
    if (allowed.includes(key)) {
      if (key === 'smtp_pass' && value === '••••••••') {
        continue;
      }
      db.setSetting(key, value);
    }
  }
  notifier.resetTransporter();
  res.json({ success: true });
});

// ─── Offline Detection Job ───────────────────────────────────────────────────

function runOfflineCheck() {
  const settings = db.getAllSettings();
  const threshold = parseInt(settings.offline_threshold || 90);

  // Get all PCs that haven't checked in recently, BUT only check real agents
  const now = Date.now();
  const rawPcs = db.getAllPcsRaw();
  const markedOffline = [];

  for (const pc of rawPcs) {
    // Only check real agents that are currently not marked offline
    if (pc._real_agent && pc.status !== 'offline') {
      const lastSeenTime = new Date(pc.last_seen).getTime();
      const secondsSince = (now - lastSeenTime) / 1000;

      if (secondsSince > threshold) {
        pc.status = 'offline';
        markedOffline.push(pc);
      }
    }
  }

  // Note: db.js periodically persists the pcs array every 60s, so we don't need to manually save

  for (const pc of markedOffline) {
    console.log(`⚠️  ${pc.hostname} marked offline (no heartbeat for ${threshold}s)`);
    const fullPc = db.getPcById(pc.id);
    const alert = db.addAlert(pc.id, pc.hostname, 'offline', 'critical',
      `${pc.hostname} went offline (no heartbeat)`);
    db.addEvent(pc.id, pc.hostname, 'offline', 'PC went offline — no heartbeat received');

    broadcast({ type: 'pc_update', data: fullPc });
    broadcast({ type: 'alert', data: alert });
    broadcast({ type: 'summary', data: db.getStatusSummary() });
    broadcast({ type: 'room_stats', data: db.getRoomStats() });
    broadcast({ type: 'unack_count', data: db.countUnackAlerts() });

    notifier.notifyOffline(fullPc).catch(console.error);
    notifier.sendSms(`🔴 OFFLINE: ${pc.hostname}`).catch(console.error);
  }
}

// Run offline check every 30 seconds
setInterval(runOfflineCheck, 30 * 1000);

// ─── Start Server ─────────────────────────────────────────────────────────────

server.listen(PORT, '0.0.0.0', () => {
  const displayHost = process.env.HOST_IP || '10.102.11.213';
  console.log('');
  console.log('╔══════════════════════════════════════════╗');
  console.log('║     Lab RMM Dashboard Server             ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log(`║  HTTP  →  http://${displayHost}:${PORT}   ║`);
  console.log(`║  WS    →  ws://${displayHost}:${PORT}     ║`);
  console.log(`║  Dashboard → http://${displayHost}:${PORT}/ ║`);
  console.log('╚══════════════════════════════════════════╝');
  console.log('');
  console.log('📊 RMM Server is running. Open dashboard in browser.');
  console.log('💡 Agent heartbeat endpoint: POST /api/heartbeat');
});
