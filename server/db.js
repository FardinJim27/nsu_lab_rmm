'use strict';
/**
 * Lab RMM — Pure JavaScript Data Store
 * In-memory store backed by JSON files. No native modules required.
 * Handles 650+ PCs with fast in-memory lookups and periodic disk persistence.
 */

const fs   = require('fs');
const path = require('path');

// Detect if running inside a pkg executable snapshot
const isPkg = typeof process.pkg !== 'undefined';
const basePath = isPkg ? process.cwd() : __dirname;
const DATA_DIR = path.join(basePath, 'data');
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

// Only retain PCs and telemetry that were reported by real agent.ps1 clients
let rawPcs   = loadJson(PC_FILE,  []);
let pcs      = rawPcs.filter(p => p && p._real_agent === true);
let rawEvts  = loadJson(EVT_FILE, []);
let events   = rawEvts.filter(e => pcs.some(p => p.id === e.pc_id));
let rawAlts  = loadJson(ALT_FILE, []);
let alerts   = rawAlts.filter(a => pcs.some(p => p.id === a.pc_id));
let settings = loadJson(SET_FILE, {});   // Key-value settings

// Clean stored json files on disk
saveJson(PC_FILE,  pcs);
saveJson(EVT_FILE, events);
saveJson(ALT_FILE, alerts);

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

// ─── Agent Data Only (No Mock/Seed PCs) ──────────────────────────────────────
// This dashboard exclusively displays PCs where the agent.ps1 script was downloaded and run.
// No synthetic or demo PCs are ever generated or loaded.

// ─── PC Helpers ───────────────────────────────────────────────────────────────

function getPcByHostname(hostname) {
  if (!hostname) return null;
  const h = String(hostname).trim().toLowerCase();
  return pcs.find(p => p.hostname && String(p.hostname).trim().toLowerCase() === h && p._real_agent) || null;
}

function getPcById(id) {
  return pcs.find(p => p.id === parseInt(id) && p._real_agent) || null;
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
      mac_address:    data.mac_address   ?? pc.mac_address,
      os_version:     data.os_version    ?? pc.os_version,
      lab_room:       data.lab_room      || pc.lab_room,
      series:         data.series        || pc.series,
      status:         'online',
      _real_agent:    true,
      agent_source:   'agent.ps1',
      cpu_percent:    parseFloat(data.cpu_percent)    || 0,
      ram_used_mb:    parseInt(data.ram_used_mb)      || 0,
      ram_total_mb:   parseInt(data.ram_total_mb)     || pc.ram_total_mb || 8192,
      disk_used_gb:   parseFloat(data.disk_used_gb)   || 0,
      disk_total_gb:  parseFloat(data.disk_total_gb)  || pc.disk_total_gb || 500,
      uptime_seconds: parseInt(data.uptime_seconds)   || 0,
      last_seen: now,
    });
  } else {
    pc = {
      id: pcIdCounter++,
      hostname:       String(hostname).trim(),
      ip_address:     data.ip_address    || '',
      mac_address:    data.mac_address   || '',
      os_version:     data.os_version    || '',
      lab_room:       data.lab_room      || 'Unknown',
      series:         data.series        || 'Unknown',
      status:         'online',
      _real_agent:    true,
      agent_source:   'agent.ps1',
      cpu_percent:    parseFloat(data.cpu_percent)    || 0,
      ram_used_mb:    parseInt(data.ram_used_mb)      || 0,
      ram_total_mb:   parseInt(data.ram_total_mb)     || 8192,
      disk_used_gb:   parseFloat(data.disk_used_gb)   || 0,
      disk_total_gb:  parseFloat(data.disk_total_gb)  || 500,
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
  let result = pcs.filter(p => p && p._real_agent === true);
  if (status) result = result.filter(p => p.status === status);
  if (room)   result = result.filter(p => p.lab_room === room);
  if (series) {
    if (series === 'pseudo_online') {
      result = result.filter(p => p.status === 'online');
    } else if (series === 'pseudo_offline') {
      result = result.filter(p => p.status === 'offline');
    } else {
      result = result.filter(p => p.series === series);
    }
  }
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
  let result = pcs.filter(p => p && p._real_agent === true);
  if (status) result = result.filter(p => p.status === status);
  if (room)   result = result.filter(p => p.lab_room === room);
  if (series) {
    if (series === 'pseudo_online') {
      result = result.filter(p => p.status === 'online');
    } else if (series === 'pseudo_offline') {
      result = result.filter(p => p.status === 'offline');
    } else {
      result = result.filter(p => p.series === series);
    }
  }
  if (search) {
    const q = search.toLowerCase();
    result = result.filter(p =>
      p.hostname.toLowerCase().includes(q) || (p.ip_address||'').includes(q)
    );
  }
  return result.length;
}

function getStatusSummary() {
  const realPcs    = pcs.filter(p => p && p._real_agent === true);
  const total      = realPcs.length;
  const online     = realPcs.filter(p => p.status === 'online').length;
  const offline    = realPcs.filter(p => p.status === 'offline').length;
  const warning    = realPcs.filter(p => p.status === 'warning').length;
  const restarting = realPcs.filter(p => p.status === 'restarting').length;
  return { total, online, offline, warning, restarting };
}

function markOffline(thresholdSeconds) {
  const cutoff = new Date(Date.now() - thresholdSeconds * 1000).toISOString();
  const markedOffline = [];
  for (const pc of pcs) {
    if (pc && pc._real_agent && pc.status !== 'offline' && pc.last_seen && pc.last_seen < cutoff) {
      pc.status = 'offline';
      markedOffline.push({ id: pc.id, hostname: pc.hostname });
    }
  }
  if (markedOffline.length) saveJson(PC_FILE, pcs);
  return markedOffline;
}

function getDistinctRooms()  { return [...new Set(pcs.filter(p => p && p._real_agent).map(p => p.lab_room).filter(Boolean))].sort(); }
function getDistinctSeries() { return [...new Set(pcs.filter(p => p && p._real_agent).map(p => p.series).filter(Boolean))].sort(); }

function getRoomStats() {
  const stats = {};
  for (const pc of pcs) {
    if (pc && pc._real_agent && pc.lab_room) {
      if (!stats[pc.lab_room]) {
        stats[pc.lab_room] = { room: pc.lab_room, online: 0, offline: 0 };
      }
      if (pc.status === 'offline') {
        stats[pc.lab_room].offline++;
      } else {
        stats[pc.lab_room].online++;
      }
    }
  }
  return Object.values(stats).sort((a, b) => a.room.localeCompare(b.room));
}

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

// Periodic disk persistence for real agent PCs
setInterval(() => saveJson(PC_FILE, pcs), 60000);

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  // PC
  upsertPc, getPcByHostname, getPcById,
  getPcsPaginated, countPcs, getStatusSummary,
  markOffline, updateStatus, updatePcMeta, deletePc,
  getDistinctRooms, getDistinctSeries, getRoomStats,
  // Events
  addEvent, getEvents,
  // Alerts
  addAlert, getAlerts, countAlerts, countUnackAlerts,
  acknowledgeAlert, acknowledgeAll,
  // Settings
  getSetting, setSetting, getAllSettings,
  // Raw access for active agent PCs
  getAllPcsRaw: () => pcs.filter(p => p && p._real_agent === true),
};
