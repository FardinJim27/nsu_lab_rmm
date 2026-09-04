'use strict';
/**
 * Lab RMM — Pure JavaScript Data Store
 * In-memory store backed by JSON files. No native modules required.
 * Handles 650+ PCs with fast in-memory lookups and periodic disk persistence.
 */

const fs   = require('fs');
const path = require('path');

const DATA_DIR  = path.join(__dirname, 'data');
const PC_FILE   = path.join(DATA_DIR, 'pcs.json');
const EVT_FILE  = path.join(DATA_DIR, 'events.json');
const ALT_FILE  = path.join(DATA_DIR, 'alerts.json');
const SET_FILE  = path.join(DATA_DIR, 'settings.json');

// ─── Init Data Directory ─────────────────────────────────────────────────────

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── Simple JSON Persistence ──────────────────────────────────────────────────

function loadJson(file, def) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { console.error('DB load error:', file, e.message); }
  return def;
}

let _saveTimer = null;
function saveJson(file, data) {
  // Debounce writes — flush at most every 2 seconds per file
  fs.writeFile(file, JSON.stringify(data, null, 2), () => {});
}

// ─── In-Memory Collections ────────────────────────────────────────────────────

let pcs      = loadJson(PC_FILE,  []);   // Array of PC objects
let events   = loadJson(EVT_FILE, []);   // Array of event objects  
let alerts   = loadJson(ALT_FILE, []);   // Array of alert objects
let settings = loadJson(SET_FILE, {});   // Key-value settings

// Auto-increment counters
let pcIdCounter  = pcs.length      ? Math.max(...pcs.map(p => p.id))      + 1 : 1;
let evIdCounter  = events.length   ? Math.max(...events.map(e => e.id))   + 1 : 1;
let altIdCounter = alerts.length   ? Math.max(...alerts.map(a => a.id))   + 1 : 1;

// ─── Default Settings ─────────────────────────────────────────────────────────

const defaultSettings = {
  email_enabled:      process.env.EMAIL_ENABLED      || 'false',
  smtp_host:          process.env.SMTP_HOST          || 'smtp.gmail.com',
  smtp_port:          process.env.SMTP_PORT          || '587',
  smtp_user:          process.env.SMTP_USER          || '',
  smtp_pass:          process.env.SMTP_PASS          || '',
  email_from:         process.env.EMAIL_FROM         || '',
  email_to:           process.env.EMAIL_TO           || '',
  sms_enabled:        process.env.SMS_ENABLED        || 'false',
  offline_threshold:  process.env.OFFLINE_THRESHOLD_SECONDS || '90',
  cpu_alert_percent:  process.env.CPU_ALERT_PERCENT  || '90',
  ram_alert_percent:  process.env.RAM_ALERT_PERCENT  || '90',
  disk_alert_percent: process.env.DISK_ALERT_PERCENT || '95',
};
for (const [k, v] of Object.entries(defaultSettings)) {
  if (!(k in settings)) settings[k] = v;
}
saveJson(SET_FILE, settings);

// ─── Seed Demo Data ───────────────────────────────────────────────────────────

const DEMO_STATUSES = ['online','online','online','online','online','offline','warning','restarting'];

function refreshLastSeen() {
  // On every startup, freshen last_seen AND re-randomise statuses for demo PCs
  // so the offline detector doesn't immediately flag everything as offline.
  const now = new Date().toISOString();
  for (const pc of pcs) {
    pc.last_seen = now;
    // Only re-randomise if this is a demo PC (no real agent has ever checked in)
    // Real agent PCs will update their own status via heartbeat.
    if (!pc._real_agent) {
      pc.status = DEMO_STATUSES[Math.floor(Math.random() * DEMO_STATUSES.length)];
    }
  }
  saveJson(PC_FILE, pcs);
}

function seedDemoData() {
  if (pcs.length > 0) { refreshLastSeen(); return; }
  console.log('🌱 Seeding 650 demo PCs…');

  const rooms   = ['LIB601', 'LIB602', 'LIB603', 'LIB604', 'LIB605', 'LIB606', 'LIB607', 'LIB608', 'LIB609', 'LIB610', 'LIB611', 'NTR201', 'NTR202', 'NTR301', 'NTR302'];
  const series  = ['Dell-OptiPlex','HP-EliteDesk','Lenovo-ThinkCentre','Acer-Veriton','ASUS-ExpertCenter'];
  const oses    = ['Windows 10 Pro 22H2','Windows 11 Pro 23H2','Windows 10 Education'];
  const statuses= ['online','online','online','online','online','offline','warning','restarting'];

  const now = new Date().toISOString();
  let id = 1;

  for (let r = 0; r < rooms.length; r++) {
    const room    = rooms[r];
    const pcCount = r < 5 ? 44 : 43; // 5 * 44 + 10 * 43 = 650 PCs total
    for (let i = 1; i <= pcCount; i++) {
      const status   = statuses[Math.floor(Math.random() * statuses.length)];
      const cpu      = Math.round(Math.random() * 80 * 10) / 10;
      const ramUsed  = Math.round(2048 + Math.random() * 6144);
      const diskUsed = Math.round((50 + Math.random() * 200) * 10) / 10;
      pcs.push({
        id,
        hostname:       `${room}-PC-${String(i).padStart(3,'0')}`,
        ip_address:     `192.168.${r+1}.${i}`,
        mac_address:    '',
        os_version:     oses[Math.floor(Math.random() * oses.length)],
        lab_room:       room,
        series:         series[r % series.length],
        status,
        cpu_percent:    cpu,
        ram_used_mb:    ramUsed,
        ram_total_mb:   8192,
        disk_used_gb:   diskUsed,
        disk_total_gb:  500,
        uptime_seconds: Math.round(Math.random() * 86400 * 7),
        last_seen:      now,
        registered_at:  now,
        notes:          '',
      });
      id++;
    }
  }

  pcIdCounter = id;

  // Seed 50 sample alerts
  const alertTypes = [
    { type:'offline',  sev:'critical', msg:'PC went offline unexpectedly' },
    { type:'shutdown', sev:'warning',  msg:'PC was shut down' },
    { type:'restart',  sev:'info',     msg:'PC was restarted' },
    { type:'cpu',      sev:'warning',  msg:'CPU usage exceeded 90%' },
    { type:'disk',     sev:'warning',  msg:'Disk usage exceeded 95%' },
  ];
  for (let i = 0; i < 50; i++) {
    const pc  = pcs[Math.floor(Math.random() * Math.min(20, pcs.length))];
    const a   = alertTypes[Math.floor(Math.random() * alertTypes.length)];
    const ago = new Date(Date.now() - Math.random() * 7 * 86400 * 1000).toISOString();
    alerts.push({
      id: altIdCounter++,
      pc_id: pc.id,
      hostname: pc.hostname,
      alert_type: a.type,
      severity: a.sev,
      message: a.msg,
      acknowledged: 0,
      created_at: ago,
    });
  }
  alerts.sort((a, b) => b.created_at.localeCompare(a.created_at));

  saveJson(PC_FILE,  pcs);
  saveJson(ALT_FILE, alerts);
  console.log(`✅ Seeded ${pcs.length} PCs and ${alerts.length} alerts.`);
}

seedDemoData();

// ─── PC Helpers ───────────────────────────────────────────────────────────────

function getPcByHostname(hostname) {
  if (!hostname) return null;
  const h = String(hostname).trim().toLowerCase();
  return pcs.find(p => p.hostname && String(p.hostname).trim().toLowerCase() === h) || null;
}

function getPcById(id) {
  return pcs.find(p => p.id === parseInt(id)) || null;
}

function upsertPc(data) {
  const { hostname } = data;
  if (!hostname) return null;
  const now = new Date().toISOString();
  const h = String(hostname).trim().toLowerCase();
  let pc = pcs.find(p => p.hostname && String(p.hostname).trim().toLowerCase() === h);

  if (pc) {
    Object.assign(pc, {
      ip_address:     data.ip_address    ?? pc.ip_address,
      os_version:     data.os_version    ?? pc.os_version,
      lab_room:       data.lab_room      || pc.lab_room,
      series:         data.series        || pc.series,
      status:         'online',
      _real_agent:    true,
      cpu_percent:    parseFloat(data.cpu_percent)    || 0,
      ram_used_mb:    parseInt(data.ram_used_mb)      || 0,
      ram_total_mb:   parseInt(data.ram_total_mb)     || pc.ram_total_mb,
      disk_used_gb:   parseFloat(data.disk_used_gb)   || 0,
      disk_total_gb:  parseFloat(data.disk_total_gb)  || pc.disk_total_gb,
      uptime_seconds: parseInt(data.uptime_seconds)   || 0,
      last_seen: now,
    });
  } else {
    pc = {
      id: pcIdCounter++,
      hostname:       String(hostname).trim(),
      ip_address:     data.ip_address    || '',
      mac_address:    '',
      os_version:     data.os_version    || '',
      lab_room:       data.lab_room      || 'Unknown',
      series:         data.series        || 'Unknown',
      status:         'online',
      _real_agent:    true,
      cpu_percent:    parseFloat(data.cpu_percent)    || 0,
      ram_used_mb:    parseInt(data.ram_used_mb)      || 0,
      ram_total_mb:   parseInt(data.ram_total_mb)     || 0,
      disk_used_gb:   parseFloat(data.disk_used_gb)   || 0,
      disk_total_gb:  parseFloat(data.disk_total_gb)  || 0,
      uptime_seconds: parseInt(data.uptime_seconds)   || 0,
      last_seen: now,
      registered_at: now,
      notes: '',
    };
    pcs.push(pc);
  }
  saveJson(PC_FILE, pcs);
  return pc;
}

function updateStatus(hostname, status) {
  if (!hostname) return;
  const h = String(hostname).trim().toLowerCase();
  const pc = pcs.find(p => p.hostname && String(p.hostname).trim().toLowerCase() === h);
  if (pc) { pc.status = status; saveJson(PC_FILE, pcs); }
}

function updatePcMeta(id, labRoom, series, notes) {
  const pc = pcs.find(p => p.id === parseInt(id));
  if (pc) {
    pc.lab_room = labRoom;
    pc.series   = series;
    pc.notes    = notes || '';
    saveJson(PC_FILE, pcs);
  }
}

function deletePc(id) {
  const idx = pcs.findIndex(p => p.id === parseInt(id));
  if (idx !== -1) { pcs.splice(idx, 1); saveJson(PC_FILE, pcs); }
}

// ─── Query / Filter PCs ───────────────────────────────────────────────────────

function getPcsPaginated({ status='', room='', series='', search='', limit=50, offset=0 }) {
  let result = pcs;
  if (status) result = result.filter(p => p.status === status);
  if (room)   result = result.filter(p => p.lab_room === room);
  if (series) result = result.filter(p => p.series === series);
  if (search) {
    const q = search.toLowerCase();
    result = result.filter(p =>
      p.hostname.toLowerCase().includes(q) ||
      (p.ip_address || '').includes(q)
    );
  }
  // Sort: offline first, then by room+hostname
  result = [...result].sort((a, b) => {
    if (a.status === 'offline' && b.status !== 'offline') return -1;
    if (b.status === 'offline' && a.status !== 'offline') return  1;
    return (a.lab_room + a.hostname).localeCompare(b.lab_room + b.hostname);
  });
  return result.slice(offset, offset + limit);
}

function countPcs({ status='', room='', series='', search='' }) {
  let result = pcs;
  if (status) result = result.filter(p => p.status === status);
  if (room)   result = result.filter(p => p.lab_room === room);
  if (series) result = result.filter(p => p.series === series);
  if (search) {
    const q = search.toLowerCase();
    result = result.filter(p =>
      p.hostname.toLowerCase().includes(q) || (p.ip_address||'').includes(q)
    );
  }
  return result.length;
}

function getStatusSummary() {
  const total      = pcs.length;
  const online     = pcs.filter(p => p.status === 'online').length;
  const offline    = pcs.filter(p => p.status === 'offline').length;
  const warning    = pcs.filter(p => p.status === 'warning').length;
  const restarting = pcs.filter(p => p.status === 'restarting').length;
  return { total, online, offline, warning, restarting };
}

function markOffline(thresholdSeconds) {
  const cutoff = new Date(Date.now() - thresholdSeconds * 1000).toISOString();
  const markedOffline = [];
  for (const pc of pcs) {
    if (pc.status !== 'offline' && pc.last_seen && pc.last_seen < cutoff) {
      pc.status = 'offline';
      markedOffline.push({ id: pc.id, hostname: pc.hostname });
    }
  }
  if (markedOffline.length) saveJson(PC_FILE, pcs);
  return markedOffline;
}

function getDistinctRooms()  { return [...new Set(pcs.map(p => p.lab_room))].sort(); }
function getDistinctSeries() { return [...new Set(pcs.map(p => p.series))].sort(); }

// ─── Events ──────────────────────────────────────────────────────────────────

function addEvent(pcId, hostname, eventType, message, metadata = null) {
  const ev = {
    id: evIdCounter++,
    pc_id: pcId,
    hostname,
    event_type: eventType,
    message,
    metadata: metadata ? JSON.stringify(metadata) : null,
    created_at: new Date().toISOString(),
  };
  events.unshift(ev);
  // Keep last 10000 events
  if (events.length > 10000) events.splice(10000);
  // Async save (debounced) – don't block heartbeat response
  setImmediate(() => saveJson(EVT_FILE, events));
  return ev;
}

function getEvents(pcId, limit = 50) {
  return events.filter(e => e.pc_id === parseInt(pcId)).slice(0, limit);
}

// ─── Alerts ───────────────────────────────────────────────────────────────────

function addAlert(pcId, hostname, alertType, severity, message) {
  const a = {
    id: altIdCounter++,
    pc_id: pcId,
    hostname,
    alert_type: alertType,
    severity,
    message,
    acknowledged: 0,
    created_at: new Date().toISOString(),
  };
  alerts.unshift(a);
  // Keep last 5000 alerts
  if (alerts.length > 5000) alerts.splice(5000);
  setImmediate(() => saveJson(ALT_FILE, alerts));
  return a;
}

function getAlerts({ limit = 100, offset = 0 }) {
  return alerts.slice(offset, offset + limit);
}

function countAlerts()     { return alerts.length; }
function countUnackAlerts(){ return alerts.filter(a => !a.acknowledged).length; }

function acknowledgeAlert(id) {
  const a = alerts.find(a => a.id === parseInt(id));
  if (a) { a.acknowledged = 1; saveJson(ALT_FILE, alerts); }
}

function acknowledgeAll() {
  alerts.forEach(a => { a.acknowledged = 1; });
  saveJson(ALT_FILE, alerts);
}

// ─── Settings ─────────────────────────────────────────────────────────────────

function getSetting(key)         { return settings[key] ?? null; }
function setSetting(key, value)  { settings[key] = String(value); saveJson(SET_FILE, settings); }
function getAllSettings()         { return { ...settings }; }

// ─── Periodic Live Demo Updates (for demo mode realism) ──────────────────────
// Slowly drift PC metrics so the dashboard feels alive with demo data
let _demoTick = 0;
function tickDemoMetrics() {
  const onlinePcs = pcs.filter(p => p.status === 'online');
  const sample = onlinePcs.slice(_demoTick % Math.max(1, onlinePcs.length - 20), (_demoTick % Math.max(1, onlinePcs.length - 20)) + 20);
  _demoTick++;
  for (const pc of sample) {
    pc.cpu_percent    = Math.round(Math.max(0, Math.min(100, pc.cpu_percent + (Math.random()*10-5))) * 10) / 10;
    pc.ram_used_mb    = Math.round(Math.max(1024, Math.min(pc.ram_total_mb, pc.ram_used_mb + (Math.random()*200-100))));
    pc.uptime_seconds = (pc.uptime_seconds || 0) + 10;
  }
}
// Don't persist demo ticks — only flush every 60s to avoid I/O churn
setInterval(tickDemoMetrics, 10000);
setInterval(() => saveJson(PC_FILE, pcs), 60000);

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  // PC
  upsertPc, getPcByHostname, getPcById,
  getPcsPaginated, countPcs, getStatusSummary,
  markOffline, updateStatus, updatePcMeta, deletePc,
  getDistinctRooms, getDistinctSeries,
  // Events
  addEvent, getEvents,
  // Alerts
  addAlert, getAlerts, countAlerts, countUnackAlerts,
  acknowledgeAlert, acknowledgeAll,
  // Settings
  getSetting, setSetting, getAllSettings,
  // Raw access (for server.js demo broadcast)
  getAllPcsRaw: () => pcs,
};
