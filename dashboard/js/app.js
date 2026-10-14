/**
 * Lab RMM — Main Application
 * WebSocket client, state management, PC detail modal, navigation
 */

const App = (() => {
  // ─── State ────────────────────────────────────────────────────
  let ws = null;
  let wsReconnectTimer = null;
  let summary = { total: 0, online: 0, offline: 0, warning: 0, restarting: 0 };
  let unackCount = 0;
  let activeModal = null;
  let pcDetailChart = null;

  // ─── DOM References ───────────────────────────────────────────
  const $ = (id) => document.getElementById(id);

  // ─── WebSocket ────────────────────────────────────────────────

  function connectWebSocket() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}`;

    updateConnectionStatus('connecting');
    ws = new WebSocket(url);

    ws.onopen = () => {
      console.log('🔌 WebSocket connected');
      updateConnectionStatus('connected');
      clearTimeout(wsReconnectTimer);
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        handleServerMessage(msg);
      } catch (e) {
        console.error('WS parse error:', e);
      }
    };

    ws.onclose = () => {
      updateConnectionStatus('disconnected');
      console.warn('🔌 WS disconnected, reconnecting in 3s...');
      wsReconnectTimer = setTimeout(connectWebSocket, 3000);
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'summary':
        updateSummary(msg.data);
        break;

      case 'pc_update':
        if (window.PCGrid) PCGrid.updatePcLive(msg.data);
        break;

      case 'PC_DELETED':
        if (window.PCGrid) PCGrid.removePcLive(msg.pc_id);
        break;

      case 'alert':
        if (window.Notifications) Notifications.fromAlert(msg.data);
        unackCount++;
        updateAlertBadge(unackCount);
        break;

      case 'unack_count':
        unackCount = msg.data;
        updateAlertBadge(unackCount);
        break;

      case 'room_stats':
        updateRoomCards(msg.data);
        break;
    }
  }

  function updateConnectionStatus(state) {
    const el = $('connection-status');
    if (!el) return;
    el.className = `connection-status ${state}`;
    el.querySelector('span').textContent =
      state === 'connected'    ? 'Live — Connected' :
      state === 'connecting'   ? 'Connecting…' :
                                 'Disconnected';
  }

  // ─── Summary Stats ────────────────────────────────────────────

  function updateSummary(data) {
    summary = { ...summary, ...data };
    animateCount('stat-total',      summary.total);
    animateCount('stat-online',     summary.online);
    animateCount('stat-offline',    summary.offline);
    animateCount('stat-warning',    (summary.warning || 0) + (summary.restarting || 0));
    updateUptime();
  }

  function animateCount(id, target) {
    const el = $(id);
    if (!el) return;
    const start = parseInt(el.textContent) || 0;
    const diff = target - start;
    if (diff === 0) return;
    const steps = 20;
    let step = 0;
    const timer = setInterval(() => {
      step++;
      el.textContent = Math.round(start + (diff * step / steps));
      if (step >= steps) clearInterval(timer);
    }, 16);
  }

  function updateUptime() {
    const el = $('stat-uptime');
    if (!el) return;
    if (!summary.total || summary.total === 0) {
      el.textContent = '—';
      return;
    }
    const pct = Math.round((summary.online / summary.total) * 100);
    el.textContent = pct + '%';
  }

  function updateAlertBadge(count) {
    document.querySelectorAll('.alert-nav-badge').forEach(b => {
      b.textContent = count > 0 ? (count > 99 ? '99+' : count) : '';
      b.style.display = count > 0 ? 'flex' : 'none';
    });
  }

  // ─── Room Cards ───────────────────────────────────────────────

  let _lastRoomStats = [];

  function renderRoomCardHTML(s) {
    const total  = (s.online || 0) + (s.offline || 0);
    const onPct  = total ? Math.round((s.online / total) * 100) : 0;
    const allOnline  = s.offline === 0 && total > 0;
    const allOffline = s.online  === 0 && total > 0;
    const statusCls  = allOnline ? 'all-online' : allOffline ? 'all-offline' : 'mixed';
    return `
      <div class="room-card ${statusCls}" data-room="${s.room}">
        <div class="room-card-header">
          <span class="room-card-name">${s.room}</span>
          <span class="room-card-total">${total} PCs</span>
        </div>
        <div class="room-card-row">
          <span class="room-card-dot online"></span>
          <span class="room-card-stat-label">Online</span>
          <span class="room-card-stat-val online">${s.online}</span>
        </div>
        <div class="room-card-row">
          <span class="room-card-dot offline"></span>
          <span class="room-card-stat-label">Offline</span>
          <span class="room-card-stat-val offline">${s.offline}</span>
        </div>
        <div class="room-bar-wrap">
          <div class="room-bar-fill" style="width:${onPct}%"></div>
        </div>
        <div class="room-bar-pct">${onPct}% online</div>
      </div>`;
  }

  function updateRoomCards(stats) {
    if (!Array.isArray(stats) || stats.length === 0) return;
    _lastRoomStats = stats;

    const roomCardsEl = $('room-cards');
    const roomEl      = $('filter-room');
    if (!roomCardsEl) return;

    const activeRoom = roomEl ? roomEl.value : '';

    // Sync the dropdown — add missing rooms, keep existing selection
    if (roomEl) {
      const existingRooms = new Set(
        Array.from(roomEl.options).map(o => o.value).filter(Boolean)
      );
      stats.forEach(s => {
        if (!existingRooms.has(s.room)) {
          const o = document.createElement('option');
          o.value = s.room;
          o.textContent = s.room;
          roomEl.appendChild(o);
        }
      });
      // Remove rooms that no longer exist
      Array.from(roomEl.options).forEach(o => {
        if (o.value && !stats.find(s => s.room === o.value)) {
          o.remove();
        }
      });
    }

    // Rebuild room cards with smooth animation
    const newHTML = stats.map(renderRoomCardHTML).join('');
    roomCardsEl.innerHTML = newHTML;

    // Restore active state
    roomCardsEl.querySelectorAll('.room-card').forEach(card => {
      if (card.dataset.room === activeRoom) card.classList.add('active');
      card.addEventListener('click', () => {
        const roomName = card.dataset.room;
        const isActive = card.classList.contains('active');
        // Toggle: clicking active card deselects it
        roomCardsEl.querySelectorAll('.room-card').forEach(c => c.classList.remove('active'));
        if (!isActive) {
          card.classList.add('active');
          if (roomEl) roomEl.value = roomName;
          if (window.PCGrid) PCGrid.setFilter('room', roomName);
        } else {
          if (roomEl) roomEl.value = '';
          if (window.PCGrid) PCGrid.setFilter('room', '');
        }
      });
    });
  }

  // ─── PC Detail Modal ──────────────────────────────────────────

  async function openPcDetail(pcId, hostname) {
    closePcDetail();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'pc-detail-modal';
    overlay.innerHTML = `
      <div class="modal" style="max-width:680px" role="dialog" aria-modal="true" aria-label="PC Details">
        <div class="modal-header">
          <div>
            <div class="modal-title" id="modal-pc-hostname">Loading…</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px" id="modal-pc-meta"></div>
          </div>
          <button class="btn-icon" id="modal-close-btn" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">
          <div style="display:flex;gap:12px;margin-bottom:20px;flex-wrap:wrap" id="modal-badges"></div>

          <!-- Metrics -->
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:20px" id="modal-metrics">
            ${['CPU', 'RAM', 'Disk'].map(m => `
              <div style="background:var(--bg-tertiary);border-radius:var(--radius-md);padding:14px">
                <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px">${m}</div>
                <div style="font-size:24px;font-weight:700;margin-bottom:6px" id="modal-${m.toLowerCase()}-val">—</div>
                <div class="progress-bar-wrap">
                  <div class="progress-bar ${m.toLowerCase()}" id="modal-${m.toLowerCase()}-bar" style="width:0%"></div>
                </div>
              </div>`).join('')}
          </div>

          <!-- Info Grid -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:20px" id="modal-info">
            ${[
              ['IP Address', 'modal-ip'],
              ['OS Version', 'modal-os'],
              ['Uptime',     'modal-uptime'],
              ['Last Seen',  'modal-lastseen'],
              ['Lab Room',   'modal-room'],
              ['Series',     'modal-series'],
            ].map(([label, id]) => `
              <div style="background:var(--bg-tertiary);border-radius:var(--radius-md);padding:12px">
                <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">${label}</div>
                <div style="font-size:13px;font-weight:500" id="${id}">—</div>
              </div>`).join('')}
          </div>

          <!-- Uptime Chart -->
          <div class="card" style="margin-bottom:20px">
            <div class="card-header"><div class="card-title">CPU History (24h)</div></div>
            <div class="card-body" style="padding:16px">
              <div class="chart-wrap"><canvas id="pc-detail-chart"></canvas></div>
            </div>
          </div>

          <!-- Event History -->
          <div class="card">
            <div class="card-header"><div class="card-title">Recent Events</div></div>
            <div class="card-body" style="padding:0">
              <div id="modal-events" style="max-height:220px;overflow-y:auto"></div>
            </div>
          </div>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    activeModal = overlay;

    $('modal-close-btn').addEventListener('click', closePcDetail);
    overlay.addEventListener('click', e => { if (e.target === overlay) closePcDetail(); });
    document.addEventListener('keydown', handleEscKey);

    // Fetch data
    try {
      const res = await fetch(`/api/pcs/${pcId}`);
      const { pc, events } = await res.json();
      populateModal(pc, events);
    } catch (err) {
      $('modal-pc-hostname').textContent = 'Error loading PC details';
    }
  }

  function populateModal(pc, events) {
    const uptimeFmt = (sec) => {
      sec = parseInt(sec) || 0;
      const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
      return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
    };

    $('modal-pc-hostname').textContent = pc.hostname;
    $('modal-pc-meta').textContent = `${pc.lab_room || '—'} · ${pc.series || '—'}`;

    // Status badge
    $('modal-badges').innerHTML = `
      <span class="badge ${pc.status}">${pc.status}</span>
      <span class="badge info" style="font-size:11px;background:rgba(56,189,248,0.15);color:var(--accent-cyan);border:1px solid rgba(56,189,248,0.3)">🤖 agent.ps1</span>
      ${pc.os_version ? `<span class="badge info" style="font-size:11px">${pc.os_version}</span>` : ''}`;

    // Metrics
    const cpuPct  = parseFloat(pc.cpu_percent || 0);
    const ramPct  = pc.ram_total_mb ? Math.round(pc.ram_used_mb / pc.ram_total_mb * 100) : 0;
    const diskPct = pc.disk_total_gb ? Math.round(pc.disk_used_gb / pc.disk_total_gb * 100) : 0;

    $('modal-cpu-val').textContent  = cpuPct.toFixed(1) + '%';
    $('modal-ram-val').textContent  = `${ramPct}% (${(pc.ram_used_mb/1024).toFixed(1)}/${(pc.ram_total_mb/1024).toFixed(0)}GB)`;
    $('modal-disk-val').textContent = `${diskPct}% (${pc.disk_used_gb}/${pc.disk_total_gb}GB)`;

    ['cpu', 'ram', 'disk'].forEach((m, i) => {
      const bar = $(`modal-${m}-bar`);
      const val = [cpuPct, ramPct, diskPct][i];
      bar.style.width = val + '%';
      bar.className = `progress-bar ${m} ${val >= 90 ? 'high' : val >= 70 ? 'warn' : ''}`;
    });

    // Info
    $('modal-ip').textContent       = pc.ip_address || 'N/A';
    $('modal-os').textContent       = pc.os_version || 'N/A';
    $('modal-uptime').textContent   = uptimeFmt(pc.uptime_seconds);
    $('modal-lastseen').textContent = pc.last_seen ? new Date(pc.last_seen).toLocaleString() : 'N/A';
    $('modal-room').textContent     = pc.lab_room || 'N/A';
    $('modal-series').textContent   = pc.series || 'N/A';

    // Chart
    if (window.Charts) {
      if (pcDetailChart) pcDetailChart.destroy();
      pcDetailChart = Charts.createUptimeChart('pc-detail-chart', 'CPU %');
    }

    // Events
    const eventsEl = $('modal-events');
    if (!events || events.length === 0) {
      eventsEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted)">No events recorded</div>`;
    } else {
      const icons = { heartbeat: '💓', shutdown: '⚠️', restart: '🔄', offline: '🔴', online: '🟢', alert: '⚡' };
      eventsEl.innerHTML = events.map(ev => `
        <div style="display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid rgba(42,45,62,0.4)">
          <span style="font-size:16px">${icons[ev.event_type] || '📋'}</span>
          <div style="flex:1">
            <div style="font-size:12px;font-weight:600;color:var(--text-primary)">${ev.message || ev.event_type}</div>
          </div>
          <div style="font-size:10px;color:var(--text-muted);white-space:nowrap">${new Date(ev.created_at).toLocaleString()}</div>
        </div>`).join('');
    }
  }

  function closePcDetail() {
    if (activeModal) {
      if (pcDetailChart) { pcDetailChart.destroy(); pcDetailChart = null; }
      activeModal.remove();
      activeModal = null;
    }
    document.removeEventListener('keydown', handleEscKey);
  }

  function handleEscKey(e) {
    if (e.key === 'Escape') closePcDetail();
  }

  // ─── Navigation ───────────────────────────────────────────────

  function initNav() {
    document.querySelectorAll('[data-nav]').forEach(item => {
      item.addEventListener('click', () => {
        const page = item.dataset.nav;
        window.location.href = page + '.html';
      });
    }); // ← was missing: closes the forEach arrow function

    // Mark active nav item
    const path = location.pathname.split('/').pop().replace('.html', '') || 'index';
    document.querySelectorAll('[data-nav]').forEach(item => {
      item.classList.toggle('active', item.dataset.nav === path);
    });
  }

  // ─── Filter Wiring ────────────────────────────────────────────

  function initFilters() {
    const statusEl  = $('filter-status');
    const roomEl    = $('filter-room');
    const seriesEl  = $('filter-series');
    const searchEl  = $('search-input');

    if (statusEl)  statusEl.addEventListener('change',  e => PCGrid.setFilter('status', e.target.value));
    if (roomEl)    roomEl.addEventListener('change',    e => {
      PCGrid.setFilter('room', e.target.value);
      const roomCardsEl = $('room-cards');
      if (roomCardsEl) {
        roomCardsEl.querySelectorAll('.room-card').forEach(c => {
          c.classList.toggle('active', c.dataset.room === e.target.value);
        });
      }
    });
    if (seriesEl)  seriesEl.addEventListener('change',  e => PCGrid.setFilter('series', e.target.value));
    if (searchEl)  searchEl.addEventListener('input',   e => PCGrid.setFilter('search', e.target.value));

    // Load filter options and room cards
    fetch('/api/stats/rooms').then(r => r.json()).then(stats => {
      updateRoomCards(stats);
    });
  }

  // ─── Auth Check ───────────────────────────────────────────────

  async function checkAuth() {
    try {
      const res = await fetch('/api/me');
      const data = await res.json();
      return data.authenticated;
    } catch { return false; }
  }

  // ─── Init ─────────────────────────────────────────────────────

  function init() {
    initNav();
    connectWebSocket();

    // Load initial summary
    fetch('/api/summary').then(r => r.json()).then(updateSummary).catch(() => {});

    // Load initial unack count
    fetch('/api/alerts?limit=1').then(r => r.json()).then(d => {
      updateAlertBadge(d.unack || 0);
    }).catch(() => {});

    // Init PC grid if on dashboard
    const gridEl = $('pc-grid');
    if (gridEl) {
      initFilters();
      PCGrid.init({
        gridEl,
        paginationEl: $('pagination'),
        onPcClick: openPcDetail,
      });
    }
  }

  return { init, updateSummary, updateRoomCards, openPcDetail };
})();

window.App = App;
document.addEventListener('DOMContentLoaded', () => App.init());
