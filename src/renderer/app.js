// ---------- Навигация ----------
const navButtons = document.querySelectorAll('.nav-btn');
const views = document.querySelectorAll('.view');

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    navButtons.forEach((b) => b.classList.remove('active'));
    views.forEach((v) => v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('view-' + btn.dataset.view).classList.add('active');
  });
});

// ---------- Демо-карточки игр ----------
const demoGames = [
  { name: 'Демо-игра 1', src: 'Steam', a: '#6d28d9', b: '#22d3ee' },
  { name: 'Демо-игра 2', src: 'Epic Games', a: '#c026d3', b: '#6d28d9' },
  { name: 'Демо-игра 3', src: 'GOG', a: '#0e7490', b: '#a020f0' },
  { name: 'Демо-игра 4', src: 'Папка D:\\Games', a: '#a020f0', b: '#be185d' },
  { name: 'Демо-игра 5', src: 'Steam', a: '#4c1d95', b: '#c026d3' },
  { name: 'Демо-игра 6', src: 'Папка D:\\Games', a: '#22d3ee', b: '#6d28d9' },
];

const grid = document.getElementById('game-grid');

function renderGames(filter) {
  grid.textContent = '';
  const q = (filter || '').trim().toLowerCase();
  demoGames
    .filter((g) => g.name.toLowerCase().includes(q))
    .forEach((g) => {
      const card = document.createElement('div');
      card.className = 'game';

      const cover = document.createElement('div');
      cover.className = 'cover';
      cover.style.background = `linear-gradient(160deg, ${g.a}, ${g.b})`;
      cover.textContent = g.name.slice(-1);

      const badge = document.createElement('div');
      badge.className = 'badge';
      badge.textContent = 'ДЕМО';

      const play = document.createElement('div');
      play.className = 'play';
      play.textContent = '▶ Играть';

      const meta = document.createElement('div');
      meta.className = 'meta';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = g.name;
      const src = document.createElement('div');
      src.className = 'src';
      src.textContent = g.src;
      meta.append(name, src);

      card.append(cover, badge, play, meta);
      grid.appendChild(card);
    });
}

renderGames('');
document.getElementById('search').addEventListener('input', (e) => renderGames(e.target.value));

// ---------- Графики мониторинга ----------
const HISTORY = 60;

function makeChart(canvasId) {
  const canvas = document.getElementById(canvasId);
  const ctx = canvas.getContext('2d');
  const data = new Array(HISTORY).fill(0);

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return; // вкладка скрыта
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // сетка
    ctx.strokeStyle = 'rgba(139, 133, 181, 0.15)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const stepX = w / (HISTORY - 1);
    const pts = data.map((v, i) => [i * stepX, h - (Math.min(v, 100) / 100) * (h - 4) - 2]);

    // заливка
    const fill = ctx.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, 'rgba(192, 38, 211, 0.35)');
    fill.addColorStop(1, 'rgba(34, 211, 238, 0.02)');
    ctx.beginPath();
    ctx.moveTo(0, h);
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // линия
    const stroke = ctx.createLinearGradient(0, 0, w, 0);
    stroke.addColorStop(0, '#22d3ee');
    stroke.addColorStop(1, '#c026d3');
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  return {
    push(v) {
      data.push(v);
      data.shift();
      draw();
    },
    draw,
  };
}

const cpuChart = makeChart('cpu-chart');
const ramChart = makeChart('ram-chart');

window.kohan.onMonitor((d) => {
  document.getElementById('cpu-value').textContent = d.cpu;
  document.getElementById('ram-value').textContent = d.ramPercent;
  document.getElementById('ram-sub').textContent =
    `${d.ramUsedGb.toFixed(1)} из ${d.ramTotalGb.toFixed(1)} ГБ`;
  cpuChart.push(d.cpu);
  ramChart.push(d.ramPercent);
});

// ---------- Данные о ПК и версия ----------
window.kohan.getVersion().then((v) => {
  document.getElementById('app-version').textContent = v;
  document.getElementById('set-version').textContent = v;
});

window.kohan.getSystemInfo().then((s) => {
  document.getElementById('pc-cpu').textContent = s.cpuModel;
  document.getElementById('pc-threads').textContent = s.cpuThreads;
  document.getElementById('pc-ram').textContent = s.ramTotalGb + ' ГБ';
  document.getElementById('pc-os').textContent = `${s.osName} (${s.arch})`;
  document.getElementById('pc-host').textContent = s.hostname;
});
