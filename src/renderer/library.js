// Библиотека игр, окно игры с профилем запуска, настройки, уведомления

// ---------- Мелкие помощники ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['checked', 'value', 'disabled', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const $ = (id) => document.getElementById(id);

const SOURCE_LABEL = { steam: 'Steam', epic: 'Epic Games', gog: 'GOG', folder: 'Папка', manual: 'Вручную' };
const PALETTE = [
  ['#6d28d9', '#22d3ee'],
  ['#c026d3', '#6d28d9'],
  ['#0e7490', '#a020f0'],
  ['#a020f0', '#be185d'],
  ['#4c1d95', '#c026d3'],
  ['#22d3ee', '#6d28d9'],
  ['#7c3aed', '#db2777'],
  ['#1d4ed8', '#c026d3'],
];

function hashStr(s) {
  let x = 0;
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
  return x;
}

function formatPlaytime(sec) {
  if (!sec) return 'Не играл';
  const m = Math.round(sec / 60);
  if (m < 1) return 'Менее минуты';
  if (m < 60) return `${m} мин`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
}

function formatDate(ts) {
  if (!ts) return 'Никогда';
  return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function showToast(message, kind) {
  const t = h('div', { class: 'toast' + (kind === 'error' ? ' toast-error' : ''), text: message });
  $('toasts').append(t);
  setTimeout(() => t.classList.add('toast-hide'), 4500);
  setTimeout(() => t.remove(), 5000);
}

function makeCover(game, cls) {
  const [a, b] = PALETTE[hashStr(game.name) % PALETTE.length];
  const el = h('div', { class: cls, text: (game.name.trim()[0] || '?').toUpperCase() });
  el.style.background = `linear-gradient(160deg, ${a}, ${b})`;
  const urls = [game.coverUrl, game.coverFallback].filter(Boolean);
  (function tryNext(i) {
    if (i >= urls.length) return;
    const img = new Image();
    img.onload = () => {
      el.textContent = '';
      el.style.background = `center / cover no-repeat url("${urls[i]}")`;
    };
    img.onerror = () => tryNext(i + 1);
    img.src = urls[i];
  })(0);
  return el;
}

// ---------- Состояние ----------
let games = [];
let running = new Set();
let cpuThreads = 8;
let scanning = false;
let openGameId = null;

async function reloadGames() {
  games = await window.kohan.listGames();
  renderLibrary();
  if (openGameId) refreshModalStats();
}

// ---------- Библиотека ----------
function visibleGames() {
  const q = $('search').value.trim().toLowerCase();
  const filter = $('filter').value;
  const sort = $('sort').value;

  let list = games.filter((g) => {
    if (filter === 'hidden') return g.hidden;
    if (g.hidden || g.missing) return false;
    if (filter === 'favorites') return g.favorite;
    if (filter === 'steam' || filter === 'epic' || filter === 'gog') return g.source === filter;
    if (filter === 'other') return g.source === 'folder' || g.source === 'manual';
    return true;
  });
  if (q) list = list.filter((g) => g.name.toLowerCase().includes(q));

  const byName = (a, b) => a.name.localeCompare(b.name, 'ru');
  list.sort((a, b) => {
    if (sort === 'last') return (b.lastPlayed || 0) - (a.lastPlayed || 0) || byName(a, b);
    if (sort === 'time') return (b.playtimeSec || 0) - (a.playtimeSec || 0) || byName(a, b);
    if (sort === 'added') return (b.addedAt || 0) - (a.addedAt || 0) || byName(a, b);
    return byName(a, b);
  });
  return list;
}

async function launchGame(id) {
  const res = await window.kohan.launch(id);
  showToast(res.message || (res.ok ? 'Запуск...' : 'Не удалось запустить'), res.ok ? undefined : 'error');
}

function renderLibrary() {
  const grid = $('game-grid');
  grid.textContent = '';
  const list = visibleGames();
  const total = games.filter((g) => !g.hidden && !g.missing).length;
  $('lib-count').textContent = total ? `(${total})` : '';
  const filtering = $('filter').value !== 'all' || $('search').value.trim();
  $('empty-state').style.display = !total && !filtering ? 'block' : 'none';

  for (const g of list) {
    const isRunning = running.has(g.id);
    const card = h('div', { class: 'game' + (g.hidden ? ' is-hidden' : '') + (isRunning ? ' is-running' : ''), onclick: () => openModal(g.id) });

    const star = h('button', {
      class: 'star' + (g.favorite ? ' on' : ''),
      title: g.favorite ? 'Убрать из избранного' : 'В избранное',
      text: g.favorite ? '★' : '☆',
      onclick: async (e) => {
        e.stopPropagation();
        await window.kohan.updateGame(g.id, { favorite: !g.favorite });
      },
    });
    const play = h('div', {
      class: 'play',
      text: isRunning ? '● Играет' : '▶ Играть',
      onclick: (e) => {
        e.stopPropagation();
        if (!isRunning) launchGame(g.id);
      },
    });

    card.append(
      makeCover(g, 'cover'),
      h('div', { class: 'badge', text: SOURCE_LABEL[g.source] || g.source }),
      star,
      play,
      h('div', { class: 'meta' }, h('div', { class: 'name', text: g.name, title: g.name }), h('div', { class: 'src', text: formatPlaytime(g.playtimeSec) }))
    );
    grid.append(card);
  }
}

async function doScan(silent) {
  if (scanning) return;
  scanning = true;
  $('btn-scan').disabled = true;
  $('btn-scan2').disabled = true;
  $('scan-status').textContent = 'Сканирование...';
  try {
    const res = await window.kohan.scan();
    if (!res.ok) {
      showToast(res.message || 'Ошибка сканирования', 'error');
      $('scan-status').textContent = '';
    } else {
      $('scan-status').textContent = res.added ? `Найдено новых игр: ${res.added}` : 'Новых игр не найдено';
      if (!silent || res.added) showToast(res.added ? `Добавлено игр: ${res.added}` : 'Новых игр не найдено');
      (res.errors || []).forEach((e) => showToast(e, 'error'));
      setTimeout(() => {
        if (!scanning) $('scan-status').textContent = '';
      }, 6000);
    }
  } finally {
    scanning = false;
    $('btn-scan').disabled = false;
    $('btn-scan2').disabled = false;
    await reloadGames();
  }
}

['search', 'filter', 'sort'].forEach((id) => $(id).addEventListener('input', renderLibrary));
$('btn-scan').addEventListener('click', () => doScan(false));
$('btn-scan2').addEventListener('click', () => doScan(false));
$('btn-add-exe').addEventListener('click', async () => {
  const res = await window.kohan.addExe();
  if (!res) return;
  await reloadGames();
  showToast(res.existed ? 'Эта игра уже есть в библиотеке' : 'Игра добавлена');
  openModal(res.id);
});

// ---------- Окно игры ----------
let modalRefs = null;

function closeModal() {
  $('modal').hidden = true;
  $('modal').textContent = '';
  openGameId = null;
  modalRefs = null;
}

function refreshModalStats() {
  const g = games.find((x) => x.id === openGameId);
  if (!g || !modalRefs) return;
  modalRefs.time.textContent = formatPlaytime(g.playtimeSec);
  modalRefs.last.textContent = formatDate(g.lastPlayed);
  modalRefs.fav.textContent = g.favorite ? '★ В избранном' : '☆ В избранное';
  modalRefs.hide.textContent = g.hidden ? 'Вернуть в библиотеку' : 'Скрыть игру';
  modalRefs.play.textContent = running.has(g.id) ? '● Играет' : '▶ Играть';
  modalRefs.play.disabled = running.has(g.id);
}

function infoRow(label, valueEl) {
  return h('div', { class: 'info-row' }, h('span', { text: label }), valueEl);
}

function openModal(id) {
  const g = games.find((x) => x.id === id);
  if (!g) return;
  openGameId = id;
  const p = { args: '', env: '', admin: false, priority: 'normal', affinity: [], cwd: '', ...(g.profile || {}) };
  const viaLauncher = g.launch && (g.launch.type === 'steam' || g.launch.type === 'epic');

  const nameInput = h('input', { class: 'input', type: 'text', value: g.name, maxlength: 120 });
  const timeEl = h('b', { text: '' });
  const lastEl = h('b', { text: '' });

  const playBtn = h('button', { class: 'btn btn-primary btn-big', onclick: () => launchGame(g.id) });
  const favBtn = h('button', {
    class: 'btn',
    onclick: async () => {
      const cur = games.find((x) => x.id === id);
      await window.kohan.updateGame(id, { favorite: !cur.favorite });
    },
  });
  const hideBtn = h('button', {
    class: 'btn',
    onclick: async () => {
      const cur = games.find((x) => x.id === id);
      await window.kohan.updateGame(id, { hidden: !cur.hidden });
      closeModal();
    },
  });
  const canRemove = g.source === 'manual' || g.source === 'folder';
  const removeBtn = canRemove
    ? h('button', {
        class: 'btn btn-danger',
        text: 'Удалить из библиотеки',
        onclick: async () => {
          if (!window.confirm(`Удалить «${g.name}» из библиотеки? Файлы игры не затрагиваются.`)) return;
          await window.kohan.removeGame(id);
          closeModal();
          showToast('Игра удалена из библиотеки');
        },
      })
    : null;

  // профиль
  const argsInput = h('input', { class: 'input', type: 'text', value: p.args, placeholder: 'например: -windowed -novid' });
  const envInput = h('textarea', { class: 'input textarea', rows: 3, placeholder: 'по одной на строку: ИМЯ=значение' });
  envInput.value = p.env;
  const cwdInput = h('input', { class: 'input', type: 'text', value: p.cwd, placeholder: 'по умолчанию - папка игры' });
  const adminCheck = h('input', { type: 'checkbox', checked: !!p.admin });
  const prioSelect = h(
    'select',
    { class: 'select select-wide' },
    ...[
      ['idle', 'Низкий'],
      ['belownormal', 'Ниже среднего'],
      ['normal', 'Обычный'],
      ['abovenormal', 'Выше среднего'],
      ['high', 'Высокий'],
    ].map(([v, t]) => h('option', { value: v, text: t }))
  );
  prioSelect.value = p.priority;

  const coreBoxes = [];
  const coreGrid = h('div', { class: 'cores' });
  for (let i = 0; i < Math.min(cpuThreads, 64); i++) {
    const cb = h('input', { type: 'checkbox', checked: p.affinity.includes(i) });
    coreBoxes.push(cb);
    coreGrid.append(h('label', { class: 'core' }, cb, h('span', { text: String(i) })));
  }

  const note = viaLauncher
    ? `Игра запускается через ${SOURCE_LABEL[g.source]}: переменные окружения, рабочая папка и права администратора здесь не применяются. ` +
      (g.source === 'steam' ? 'Аргументы передаются в Steam. ' : 'Аргументы запуска для Epic не применяются. ') +
      'Приоритет и ядра применяются через 10-20 секунд после старта игры.'
    : 'Приоритет и ядра применяются через 10-20 секунд после старта игры. При запуске от администратора они не применяются.';

  const saveBtn = h('button', {
    class: 'btn btn-primary',
    text: 'Сохранить',
    onclick: async () => {
      await window.kohan.updateGame(id, {
        name: nameInput.value,
        profile: {
          args: argsInput.value,
          env: envInput.value,
          cwd: cwdInput.value.trim(),
          admin: adminCheck.checked,
          priority: prioSelect.value,
          affinity: coreBoxes.map((cb, i) => (cb.checked ? i : -1)).filter((i) => i >= 0),
        },
      });
      showToast('Сохранено');
      closeModal();
    },
  });

  const modal = h(
    'div',
    { class: 'modal' },
    h('button', { class: 'modal-close', text: '×', title: 'Закрыть', onclick: closeModal }),
    h(
      'div',
      { class: 'modal-top' },
      makeCover(g, 'modal-cover'),
      h(
        'div',
        { class: 'modal-main' },
        nameInput,
        h('div', { class: 'modal-badge', text: SOURCE_LABEL[g.source] || g.source }),
        infoRow('Время в игре', timeEl),
        infoRow('Последний запуск', lastEl),
        infoRow('Папка', h('b', { class: 'path', text: g.installDir || '—', title: g.installDir || '' })),
        infoRow('Файл запуска', h('b', { class: 'path', text: g.exePath || `через ${SOURCE_LABEL[g.source]}`, title: g.exePath || '' })),
        g.missing ? h('div', { class: 'warn', text: 'Игра больше не найдена на диске (удалена или перемещена).' }) : null,
        h('div', { class: 'row-actions' }, playBtn, favBtn, hideBtn, removeBtn)
      )
    ),
    h(
      'div',
      { class: 'modal-profile' },
      h('div', { class: 'card-title', text: 'Профиль запуска' }),
      h('div', { class: 'form-grid' },
        h('label', { text: 'Аргументы запуска' }), argsInput,
        h('label', { text: 'Переменные окружения' }), envInput,
        h('label', { text: 'Рабочая папка' }), cwdInput,
        h('label', { text: 'Приоритет процесса' }), prioSelect,
        h('label', { text: 'Администратор' }), h('label', { class: 'check' }, adminCheck, h('span', { text: 'Запускать от имени администратора' }))
      ),
      h('div', { class: 'form-label', text: 'Ядра процессора (ничего не выбрано = все ядра)' }),
      coreGrid,
      h('div', { class: 'hint', text: note }),
      h('div', { class: 'row-actions end' }, h('button', { class: 'btn', text: 'Закрыть', onclick: closeModal }), saveBtn)
    )
  );

  modalRefs = { time: timeEl, last: lastEl, fav: favBtn, hide: hideBtn, play: playBtn };
  const overlay = $('modal');
  overlay.textContent = '';
  overlay.append(modal);
  overlay.hidden = false;
  refreshModalStats();
}

$('modal').addEventListener('mousedown', (e) => {
  if (e.target === $('modal')) closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openGameId) closeModal();
});

// ---------- Настройки ----------
async function renderFolders() {
  const s = await window.kohan.getSettings();
  cpuThreads = s.cpuThreads;
  const list = $('folder-list');
  list.textContent = '';
  if (!s.folders.length) {
    list.append(h('div', { class: 'hint', text: 'Папки пока не добавлены.' }));
    return;
  }
  for (const f of s.folders) {
    list.append(
      h('div', { class: 'folder-item' },
        h('span', { class: 'path', text: f, title: f }),
        h('button', {
          class: 'btn btn-small',
          text: 'Убрать',
          onclick: async () => {
            await window.kohan.removeFolder(f);
            renderFolders();
          },
        })
      )
    );
  }
}

$('btn-add-folder').addEventListener('click', async () => {
  const before = (await window.kohan.getSettings()).folders.length;
  const folders = await window.kohan.addFolder();
  await renderFolders();
  if (folders.length > before) doScan(false);
});

$('btn-export').addEventListener('click', async () => {
  const res = await window.kohan.exportData();
  if (res.ok) showToast('Сохранено: ' + res.file);
  else if (res.message) showToast('Не удалось сохранить: ' + res.message, 'error');
});

$('btn-import').addEventListener('click', async () => {
  const res = await window.kohan.importData();
  if (res.ok) {
    showToast(`Загружено игр: ${res.games}, новых папок: ${res.folders}`);
    await renderFolders();
    await reloadGames();
  } else if (res.message) {
    showToast(res.message, 'error');
  }
});

// ---------- События из главного процесса ----------
window.kohan.onGamesChanged(() => reloadGames());
window.kohan.onRunning((ids) => {
  running = new Set(ids);
  renderLibrary();
  if (openGameId) refreshModalStats();
});
window.kohan.onToast((m) => showToast(m, 'error'));

// ---------- Старт ----------
(async () => {
  await renderFolders();
  await reloadGames();
  doScan(true); // тихое сканирование при каждом запуске
})();
