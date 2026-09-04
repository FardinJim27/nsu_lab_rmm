'use strict';
require('dotenv').config();
const nodemailer = require('nodemailer');
const db = require('./db');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  const settings = db.getAllSettings();
  if (settings.email_enabled !== 'true') return null;

  transporter = nodemailer.createTransport({
    host: settings.smtp_host || process.env.SMTP_HOST,
    port: parseInt(settings.smtp_port || process.env.SMTP_PORT || '587'),
    secure: (settings.smtp_port === '465'),
    auth: {
      user: settings.smtp_user || process.env.SMTP_USER,
      pass: settings.smtp_pass || process.env.SMTP_PASS,
    },
    tls: { rejectUnauthorized: false },
  });
  return transporter;
}

// Reset transporter when settings change
function resetTransporter() {
  transporter = null;
}

// ─── Email Templates ─────────────────────────────────────────────────────────

function buildEmailHtml(title, color, icon, pc, details) {
  return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; background: #0B0D15; margin: 0; padding: 20px; }
    .container { max-width: 600px; margin: 0 auto; background: #13151f; border-radius: 12px; overflow: hidden; border: 1px solid #2a2d3e; }
    .header { background: ${color}; padding: 24px; text-align: center; }
    .header h1 { color: white; margin: 0; font-size: 22px; }
    .header .icon { font-size: 40px; margin-bottom: 8px; }
    .body { padding: 28px; }
    .pc-name { font-size: 28px; font-weight: 700; color: #ffffff; margin-bottom: 4px; }
    .pc-sub { color: #8b8fa8; font-size: 14px; margin-bottom: 24px; }
    .detail-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 24px; }
    .detail-item { background: #1a1d2e; border-radius: 8px; padding: 14px; }
    .detail-label { color: #8b8fa8; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 4px; }
    .detail-value { color: #ffffff; font-size: 16px; font-weight: 600; }
    .timestamp { color: #8b8fa8; font-size: 13px; text-align: center; padding-top: 16px; border-top: 1px solid #2a2d3e; }
    .footer { background: #0B0D15; padding: 16px; text-align: center; color: #555; font-size: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="icon">${icon}</div>
      <h1>${title}</h1>
    </div>
    <div class="body">
      <div class="pc-name">${pc.hostname}</div>
      <div class="pc-sub">${pc.lab_room} · ${pc.series} · ${pc.ip_address || 'N/A'}</div>
      <div class="detail-grid">
        ${details.map(d => `
          <div class="detail-item">
            <div class="detail-label">${d.label}</div>
            <div class="detail-value">${d.value}</div>
          </div>
        `).join('')}
      </div>
      <div class="timestamp">Alert generated at ${new Date().toLocaleString()}</div>
    </div>
    <div class="footer">Lab RMM Dashboard · Automated Alert System</div>
  </div>
</body>
</html>`;
}

// ─── Notification Functions ──────────────────────────────────────────────────

async function sendEmail(subject, html) {
  const t = getTransporter();
  if (!t) return false;
  const settings = db.getAllSettings();
  const to = settings.email_to || process.env.EMAIL_TO;
  const from = settings.email_from || process.env.EMAIL_FROM;
  if (!to || !from) return false;

  try {
    await t.sendMail({ from, to, subject, html });
    console.log(`📧 Email sent: ${subject}`);
    return true;
  } catch (err) {
    console.error('📧 Email error:', err.message);
    return false;
  }
}

async function notifyOffline(pc) {
  const subject = `🔴 PC OFFLINE: ${pc.hostname}`;
  const html = buildEmailHtml(
    'PC Went Offline', '#dc3545', '🔴', pc,
    [
      { label: 'Lab Room', value: pc.lab_room },
      { label: 'IP Address', value: pc.ip_address || 'N/A' },
      { label: 'OS', value: pc.os_version || 'N/A' },
      { label: 'Last Seen', value: pc.last_seen ? new Date(pc.last_seen).toLocaleString() : 'N/A' },
    ]
  );
  return sendEmail(subject, html);
}

async function notifyShutdown(pc) {
  const subject = `⚠️ PC SHUTDOWN: ${pc.hostname}`;
  const html = buildEmailHtml(
    'PC Was Shut Down', '#fd7e14', '⚠️', pc,
    [
      { label: 'Lab Room', value: pc.lab_room },
      { label: 'IP Address', value: pc.ip_address || 'N/A' },
      { label: 'Last CPU', value: `${pc.cpu_percent}%` },
      { label: 'Last RAM', value: `${Math.round(pc.ram_used_mb / 1024 * 10) / 10}GB / ${Math.round(pc.ram_total_mb / 1024)}GB` },
    ]
  );
  return sendEmail(subject, html);
}

async function notifyRestart(pc) {
  const subject = `🔄 PC RESTARTING: ${pc.hostname}`;
  const html = buildEmailHtml(
    'PC Is Restarting', '#0d6efd', '🔄', pc,
    [
      { label: 'Lab Room', value: pc.lab_room },
      { label: 'IP Address', value: pc.ip_address || 'N/A' },
      { label: 'Uptime Before', value: formatUptime(pc.uptime_seconds) },
      { label: 'Series', value: pc.series || 'N/A' },
    ]
  );
  return sendEmail(subject, html);
}

async function notifyHighCpu(pc) {
  const subject = `⚡ HIGH CPU: ${pc.hostname} (${pc.cpu_percent}%)`;
  const html = buildEmailHtml(
    'High CPU Usage Detected', '#ffc107', '⚡', pc,
    [
      { label: 'CPU Usage', value: `${pc.cpu_percent}%` },
      { label: 'Lab Room', value: pc.lab_room },
      { label: 'IP Address', value: pc.ip_address || 'N/A' },
      { label: 'RAM Used', value: `${Math.round(pc.ram_used_mb / 1024 * 10) / 10}GB` },
    ]
  );
  return sendEmail(subject, html);
}

async function notifyHighDisk(pc) {
  const diskPct = Math.round(pc.disk_used_gb / pc.disk_total_gb * 100);
  const subject = `💾 DISK FULL: ${pc.hostname} (${diskPct}%)`;
  const html = buildEmailHtml(
    'Disk Space Critical', '#6f42c1', '💾', pc,
    [
      { label: 'Disk Usage', value: `${diskPct}%` },
      { label: 'Used / Total', value: `${pc.disk_used_gb}GB / ${pc.disk_total_gb}GB` },
      { label: 'Lab Room', value: pc.lab_room },
      { label: 'IP Address', value: pc.ip_address || 'N/A' },
    ]
  );
  return sendEmail(subject, html);
}

// ─── SMS (Twilio) ────────────────────────────────────────────────────────────

async function sendSms(message) {
  const settings = db.getAllSettings();
  if (settings.sms_enabled !== 'true') return false;

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  const to = process.env.TWILIO_TO;
  if (!sid || !token || !from || !to) return false;

  try {
    // Dynamic import avoids requiring twilio if not used
    const twilio = require('twilio');
    const client = twilio(sid, token);
    await client.messages.create({ body: message, from, to });
    console.log(`📱 SMS sent: ${message.substring(0, 40)}...`);
    return true;
  } catch (err) {
    console.error('📱 SMS error:', err.message);
    return false;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatUptime(seconds) {
  if (!seconds) return '0m';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

module.exports = {
  notifyOffline,
  notifyShutdown,
  notifyRestart,
  notifyHighCpu,
  notifyHighDisk,
  sendSms,
  resetTransporter,
};
