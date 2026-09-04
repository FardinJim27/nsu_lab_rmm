/**
 * Lab RMM — Toast Notifications
 */

const Notifications = (() => {
  let container = null;

  function getContainer() {
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  const ICONS = {
    critical: '🔴',
    warning:  '⚠️',
    info:     '🔵',
    success:  '✅',
    offline:  '🔴',
    shutdown: '⚠️',
    restart:  '🔄',
    online:   '🟢',
    cpu:      '⚡',
    disk:     '💾',
    ram:      '🧠',
  };

  function show({ title, message, type = 'info', duration = 5000 }) {
    const c = getContainer();
    const icon = ICONS[type] || ICONS.info;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <span class="toast-icon">${icon}</span>
      <div class="toast-body">
        <div class="toast-title">${escHtml(title)}</div>
        <div class="toast-msg">${escHtml(message || '')}</div>
      </div>
      <button class="toast-close" aria-label="Close">✕</button>
    `;

    toast.querySelector('.toast-close').addEventListener('click', () => remove(toast));
    c.appendChild(toast);

    if (duration > 0) {
      setTimeout(() => remove(toast), duration);
    }

    return toast;
  }

  function remove(toast) {
    if (!toast.isConnected) return;
    toast.classList.add('removing');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }

  function fromAlert(alert) {
    const typeMap = {
      offline:  { type: 'critical', title: 'PC Offline' },
      shutdown: { type: 'warning',  title: 'PC Shutdown' },
      restart:  { type: 'info',     title: 'PC Restarting' },
      online:   { type: 'success',  title: 'PC Online' },
      cpu:      { type: 'warning',  title: 'High CPU Alert' },
      disk:     { type: 'warning',  title: 'Disk Space Alert' },
      ram:      { type: 'warning',  title: 'High RAM Alert' },
    };
    const config = typeMap[alert.alert_type] || { type: 'info', title: 'Alert' };
    show({ ...config, message: alert.message });
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return { show, fromAlert };
})();

window.Notifications = Notifications;
