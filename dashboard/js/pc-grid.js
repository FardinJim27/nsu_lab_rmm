/**
 * Lab RMM — PC Grid Renderer
 * Handles paginated, filtered, virtual-rendered grid of PC cards
 */

const PCGrid = (() => {
  // State
  let allPcs = [];        // Current page of PCs from server
  let pcMap = {};         // hostname -> pc object (for live updates)
  let pagination = { page: 1, limit: 50, total: 0, pages: 1 };
  let filters = { status: '', room: '', series: '', search: '' };
  let onPcClick = null;
  let gridEl = null;
  let paginationEl = null;
  let isLoading = false;
  let debounceTimer = null;

  // ─── Helpers ──────────────────────────────────────────────────

  function fmt(n, dec = 0) {
    return Number(n || 0).toFixed(dec);
  }

  function pct(used, total) {
    if (!total) return 0;
    return Math.round((used / total) * 100);
  }

  function barClass(val) {
    if (val >= 90) return 'high';
    if (val >= 70) return 'warn';
    return '';
  }

  function uptimeFmt(sec) {
    sec = Math.max(0, parseInt(sec) || 0);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function statusLabel(s) {
    return { online: 'Online', offline: 'Offline', warning: 'Warning', restarting: 'Restarting' }[s] || s;
  }

  // ─── Card Template ─────────────────────────────────────────────

  function renderCard(pc) {
    const cpuPct  = parseFloat(pc.cpu_percent || 0);
    const ramPct  = pct(pc.ram_used_mb, pc.ram_total_mb);
    const diskPct = pct(pc.disk_used_gb, pc.disk_total_gb);

    return `
      <div class="pc-card ${pc.status}" data-hostname="${pc.hostname}" data-id="${pc.id}"
           role="button" tabindex="0" aria-label="PC ${pc.hostname} - ${statusLabel(pc.status)}">
        <div class="pc-card-header">
          <div class="pc-hostname" title="${pc.hostname}">${pc.hostname}</div>
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:10px;font-weight:600;padding:2px 6px;border-radius:4px;background:rgba(56,189,248,0.12);color:var(--accent-cyan);border:1px solid rgba(56,189,248,0.25)" title="Running agent.ps1">🤖 agent.ps1</span>
            <div class="status-dot ${pc.status}" title="${statusLabel(pc.status)}"></div>
          </div>
        </div>
        <div class="pc-room">${pc.lab_room || 'Unknown'} · ${pc.series || ''}</div>
        ${pc.status !== 'offline' ? `
        <div class="pc-metrics">
          <div class="pc-metric">
            <div class="metric-bar-wrap">
              <div class="metric-bar cpu ${barClass(cpuPct)}" style="width:${cpuPct}%"></div>
            </div>
            <div class="metric-value">${fmt(cpuPct)}%</div>
            <div class="metric-label">CPU</div>
          </div>
          <div class="pc-metric">
            <div class="metric-bar-wrap">
              <div class="metric-bar ram ${barClass(ramPct)}" style="width:${ramPct}%"></div>
            </div>
            <div class="metric-value">${fmt(ramPct)}%</div>
            <div class="metric-label">RAM</div>
          </div>
          <div class="pc-metric">
            <div class="metric-bar-wrap">
              <div class="metric-bar disk ${barClass(diskPct)}" style="width:${diskPct}%"></div>
            </div>
            <div class="metric-value">${fmt(diskPct)}%</div>
            <div class="metric-label">Disk</div>
          </div>
        </div>
        <div class="pc-ip"><span style="font-family:monospace;font-weight:600;color:var(--accent-cyan)">🌐 ${pc.ip_address || 'No IP'}</span> · ↑${uptimeFmt(pc.uptime_seconds)}</div>
        ` : `<div class="pc-ip" style="color:var(--status-offline);margin-top:8px">${pc.ip_address ? `<span style="color:var(--text-secondary);font-family:monospace;margin-right:6px">🌐 ${pc.ip_address}</span>· ` : ''}⚠ Offline${pc.last_seen ? ' · Last: ' + timeAgo(pc.last_seen) : ''}</div>`}
      </div>`;
  }

  function timeAgo(dt) {
    if (!dt) return '';
    // Handle both 'YYYY-MM-DDTHH:MM:SS.sssZ' and 'YYYY-MM-DDTHH:MM:SS.sss' (no Z)
    const ts = dt.endsWith('Z') ? dt : dt + 'Z';
    const diff = Math.round((Date.now() - new Date(ts).getTime()) / 1000);
    if (isNaN(diff) || diff < 0) return 'just now';
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff/60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff/3600)}h ago`;
    return `${Math.floor(diff/86400)}d ago`;
  }

  // ─── Render Grid ───────────────────────────────────────────────

  function renderGrid() {
    if (!gridEl) return;
    if (isLoading) {
      gridEl.innerHTML = Array(12).fill(0).map(() =>
        `<div class="pc-card skeleton" style="height:130px"></div>`
      ).join('');
      return;
    }
    if (allPcs.length === 0) {
      const hasFilters = filters.status || filters.room || filters.series || filters.search;
      if (hasFilters) {
        gridEl.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--text-muted)">
            <div style="font-size:44px;margin-bottom:12px">🔍</div>
            <div style="font-size:16px;font-weight:600;margin-bottom:8px">No matching agent.ps1 PCs found</div>
            <div style="font-size:13px">Try clearing or adjusting your search filters</div>
          </div>`;
      } else {
        gridEl.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:60px 24px;background:var(--bg-secondary);border:1px dashed var(--border-color);border-radius:var(--radius-lg);margin:16px 0">
            <div style="font-size:48px;margin-bottom:14px">🤖</div>
            <div style="font-size:18px;font-weight:700;color:var(--text-primary);margin-bottom:8px">Waiting for agent.ps1 Connections</div>
            <div style="font-size:13px;color:var(--text-secondary);max-width:560px;margin:0 auto 20px;line-height:1.5">
              This dashboard is configured to <strong>only display PCs where agent.ps1 has been installed</strong>. Run the installer command on any lab PC to register it and begin real-time telemetry tracking.
            </div>
            <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap">
              <a href="/agent.ps1" download class="btn btn-primary" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;padding:8px 16px;border-radius:var(--radius-md);font-size:13px;font-weight:600">
                📥 Download agent.ps1
              </a>
              <button class="btn btn-secondary" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;border-radius:var(--radius-md);font-size:13px;font-weight:600" onclick="navigator.clipboard.writeText('powershell -ExecutionPolicy Bypass -Command &quot;[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]\'Tls12,Tls13\'; Invoke-WebRequest -Uri \'' + location.origin + '/agent.ps1\' -OutFile \'C:\\RMM\\agent.ps1\' -UseBasicParsing; powershell -ExecutionPolicy Bypass -File \'C:\\RMM\\agent.ps1\' -Install -ServerUrl \'' + location.origin + '\'&quot;').then(() => { if (window.Notifications) Notifications.toast('PowerShell command copied to clipboard!', 'success'); else alert('Command copied to clipboard!'); })">
                📋 Copy Install Command
              </button>
            </div>
          </div>`;
      }
      return;
    }
    gridEl.innerHTML = allPcs.map(renderCard).join('');

    // Attach click handlers
    gridEl.querySelectorAll('.pc-card').forEach(card => {
      const handler = () => {
        if (onPcClick) onPcClick(parseInt(card.dataset.id), card.dataset.hostname);
      };
      card.addEventListener('click', handler);
      card.addEventListener('keydown', e => { if (e.key === 'Enter') handler(); });
    });
  }

  // ─── Pagination ────────────────────────────────────────────────

  function renderPagination() {
    if (!paginationEl) return;
    const { page, pages, total, limit } = pagination;
    const start = (page - 1) * limit + 1;
    const end = Math.min(page * limit, total);

    let html = `
      <span style="font-size:12px;color:var(--text-muted);margin-right:12px">
        Showing ${start}–${end} of ${total} PCs
      </span>
      <button class="page-btn" id="pg-prev" ${page <= 1 ? 'disabled' : ''}>‹</button>`;

    // Page numbers (show limited range)
    const range = 5;
    let start_p = Math.max(1, page - Math.floor(range/2));
    let end_p   = Math.min(pages, start_p + range - 1);
    if (end_p - start_p < range - 1) start_p = Math.max(1, end_p - range + 1);

    if (start_p > 1)  html += `<button class="page-btn" data-page="1">1</button>${start_p > 2 ? '<span style="color:var(--text-muted);padding:0 4px">…</span>' : ''}`;
    for (let p = start_p; p <= end_p; p++) {
      html += `<button class="page-btn ${p === page ? 'active' : ''}" data-page="${p}">${p}</button>`;
    }
    if (end_p < pages) html += `${end_p < pages - 1 ? '<span style="color:var(--text-muted);padding:0 4px">…</span>' : ''}<button class="page-btn" data-page="${pages}">${pages}</button>`;

    html += `<button class="page-btn" id="pg-next" ${page >= pages ? 'disabled' : ''}>›</button>`;

    paginationEl.innerHTML = html;

    paginationEl.querySelectorAll('.page-btn[data-page]').forEach(btn => {
      btn.addEventListener('click', () => goToPage(parseInt(btn.dataset.page)));
    });
    const prev = paginationEl.querySelector('#pg-prev');
    const next = paginationEl.querySelector('#pg-next');
    if (prev) prev.addEventListener('click', () => goToPage(page - 1));
    if (next) next.addEventListener('click', () => goToPage(page + 1));
  }

  function goToPage(page) {
    if (page < 1 || page > pagination.pages) return;
    pagination.page = page;
    fetchPcs();
  }

  // ─── Fetch from API ────────────────────────────────────────────

  async function fetchPcs() {
    isLoading = true;
    renderGrid();

    const params = new URLSearchParams({
      page:   pagination.page,
      limit:  pagination.limit,
      status: filters.status,
      room:   filters.room,
      series: filters.series,
      search: filters.search,
    });

    try {
      const res = await fetch(`/api/pcs?${params}`);
      const data = await res.json();
      allPcs = data.pcs || [];
      pagination = { ...pagination, ...data.pagination };
      allPcs.forEach(pc => { pcMap[pc.hostname] = pc; });

      isLoading = false;
      renderGrid();
      renderPagination();

      // Notify app of summary
      if (data.summary && window.App) window.App.updateSummary(data.summary);
    } catch (err) {
      console.error('Failed to fetch PCs:', err);
      isLoading = false;
      gridEl.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:60px;color:var(--status-offline)">
          <div style="font-size:32px;margin-bottom:12px">⚠️</div>
          <div>Failed to load PCs. Is the server running?</div>
          <button class="btn btn-secondary" style="margin-top:16px" onclick="PCGrid.refresh()">Retry</button>
        </div>`;
    }
  }

  // ─── Live Update (from WebSocket) ─────────────────────────────

  function updatePcLive(updatedPc) {
    if (!updatedPc || !updatedPc.hostname) return;
    const h = String(updatedPc.hostname).trim().toLowerCase();
    const isNew = !pcMap[h] && !pcMap[updatedPc.hostname];
    pcMap[h] = updatedPc;
    pcMap[updatedPc.hostname] = updatedPc;

    const idx = allPcs.findIndex(p => p.hostname && String(p.hostname).trim().toLowerCase() === h);

    if (idx === -1) {
      // Brand-new PC just connected (booted) — add it to the grid live
      if (isNew || updatedPc.status !== 'offline') {
        allPcs.unshift(updatedPc);
        // Remove empty state if present
        const empty = gridEl?.querySelector('[style*="No PCs found"], [style*="grid-column:1/-1"]');
        if (empty) empty.remove();

        const newCard = document.createElement('div');
        newCard.innerHTML = renderCard(updatedPc);
        const newCardEl = newCard.firstElementChild;
        newCardEl.style.transition = 'box-shadow 0.4s ease, opacity 0.4s ease';
        newCardEl.style.opacity = '0';
        gridEl?.prepend(newCardEl);
        requestAnimationFrame(() => {
          newCardEl.style.opacity = '1';
          newCardEl.style.boxShadow = '0 0 0 2px var(--status-online)';
          setTimeout(() => { newCardEl.style.boxShadow = ''; }, 1200);
        });
        newCardEl.addEventListener('click', () => {
          if (onPcClick) onPcClick(parseInt(newCardEl.dataset.id), newCardEl.dataset.hostname);
        });
      }
      return;
    }

    allPcs[idx] = updatedPc;

    // Update just that card's DOM
    const allCards = Array.from(gridEl?.querySelectorAll('.pc-card') || []);
    const card = allCards.find(c => {
      const cHost = c.dataset.hostname ? String(c.dataset.hostname).trim().toLowerCase() : '';
      const cId = c.dataset.id ? String(c.dataset.id) : '';
      return cHost === h || (updatedPc.id && cId === String(updatedPc.id));
    });

    if (card) {
      const newCard = document.createElement('div');
      newCard.innerHTML = renderCard(updatedPc);
      const newCardEl = newCard.firstElementChild;

      // Highlight flash — green for coming online, red for going offline
      const flashColor = updatedPc.status === 'online' ? 'var(--status-online)'
                       : updatedPc.status === 'offline' ? 'var(--status-offline)'
                       : 'var(--accent-purple)';
      newCardEl.style.transition = 'box-shadow 0.3s ease';
      card.replaceWith(newCardEl);
      newCardEl.style.boxShadow = `0 0 0 2px ${flashColor}`;
      setTimeout(() => { newCardEl.style.boxShadow = ''; }, 1200);

      newCardEl.addEventListener('click', () => {
        if (onPcClick) onPcClick(parseInt(newCardEl.dataset.id), newCardEl.dataset.hostname);
      });
    }
  }

  function removePcLive(pcId) {
    // Remove from our local arrays
    const idx = allPcs.findIndex(p => p.id === pcId);
    if (idx !== -1) {
      const pc = allPcs[idx];
      allPcs.splice(idx, 1);
      
      const hostname = pc.hostname.toLowerCase();
      if (pcMap[hostname]) delete pcMap[hostname];
      if (pcMap[pc.hostname]) delete pcMap[pc.hostname];
      
      // Remove from the DOM instantly
      const card = gridEl?.querySelector(`.pc-card[data-id="${pcId}"]`);
      if (card) {
        card.style.opacity = '0';
        card.style.transform = 'scale(0.9)';
        setTimeout(() => { card.remove(); }, 300);
      }
    }
  }

  // ─── Filter / Search ───────────────────────────────────────────

  function setFilter(key, value) {
    filters[key] = value;
    pagination.page = 1;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(fetchPcs, key === 'search' ? 350 : 0);
  }

  // ─── Init ──────────────────────────────────────────────────────

  function init({ gridEl: _grid, paginationEl: _pg, onPcClick: _cb }) {
    gridEl = _grid;
    paginationEl = _pg;
    onPcClick = _cb;
    fetchPcs();
  }

  return {
    init,
    refresh: fetchPcs,
    updatePcLive,
    removePcLive,
    setFilter,
    setLimit: (n) => { pagination.limit = n; pagination.page = 1; fetchPcs(); },
  };
})();

window.PCGrid = PCGrid;
