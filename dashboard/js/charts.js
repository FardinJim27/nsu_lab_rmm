/**
 * Lab RMM — Charts Module
 * Uptime chart + metric sparklines using Chart.js
 */

const Charts = (() => {

  function createUptimeChart(canvasId, label = 'CPU %') {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    // Generate demo 24h data
    const hours = Array.from({ length: 24 }, (_, i) => {
      const h = (new Date().getHours() - 23 + i + 24) % 24;
      return `${String(h).padStart(2, '0')}:00`;
    });

    const data = Array.from({ length: 24 }, () => Math.round(10 + Math.random() * 70));

    return new Chart(canvas, {
      type: 'line',
      data: {
        labels: hours,
        datasets: [{
          label,
          data,
          borderColor: '#6366f1',
          backgroundColor: 'rgba(99,102,241,0.1)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.4,
          fill: true,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#13151f',
            borderColor: '#2a2d3e',
            borderWidth: 1,
            titleColor: '#a0a4be',
            bodyColor: '#ffffff',
            padding: 10,
          },
        },
        scales: {
          x: {
            grid: { color: 'rgba(42,45,62,0.6)', drawBorder: false },
            ticks: { color: '#6b6f85', font: { size: 10 }, maxRotation: 0 },
          },
          y: {
            min: 0, max: 100,
            grid: { color: 'rgba(42,45,62,0.6)', drawBorder: false },
            ticks: { color: '#6b6f85', font: { size: 10 }, callback: v => v + '%' },
          },
        },
      },
    });
  }

  function createMetricChart(canvasId, values, color = '#6366f1') {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    return new Chart(canvas, {
      type: 'line',
      data: {
        labels: values.map((_, i) => i),
        datasets: [{
          data: values,
          borderColor: color,
          backgroundColor: `${color}20`,
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.4,
          fill: true,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: {
          x: { display: false },
          y: { display: false, min: 0, max: 100 },
        },
        animation: { duration: 300 },
      },
    });
  }

  function createDoughnut(canvasId, online, offline, warning, restarting) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    return new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: ['Online', 'Offline', 'Warning', 'Restarting'],
        datasets: [{
          data: [online, offline, warning, restarting],
          backgroundColor: ['#22c55e', '#ef4444', '#f59e0b', '#3b82f6'],
          borderWidth: 0,
          hoverOffset: 4,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '75%',
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            backgroundColor: '#13151f',
            borderColor: '#2a2d3e',
            borderWidth: 1,
            titleColor: '#a0a4be',
            bodyColor: '#ffffff',
          },
        },
      },
    });
  }

  return { createUptimeChart, createMetricChart, createDoughnut };
})();

window.Charts = Charts;
