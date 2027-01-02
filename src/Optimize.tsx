import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { score } from "./gpu";
import { AiMode } from "./Ai";
import { Requirements } from "./Requirements";
import { Notice } from "./Notice";

export type Specs = { vram: number; ram: number; width: number; height: number; hz: number; cpu: string };
type Check = { id: string; title: string; current: string; value: string; target: string; ok: boolean; button: string };
type Boost = { apps: string[]; force: boolean; reopen: boolean };
const presets = ["Низкие", "Средние", "Высокие", "Ультра"];

// грубый класс видеокарты по названию: 0 слабая … 3 мощная
function tier(name: string, vram: number) {
  const n = name.toUpperCase();
  let m = n.match(/(RTX|GTX) ?(\d\d)(\d\d)/);
  if (m) {
    const gen = +m[2], cls = +m[3];
    const score = cls + (m[1] === "RTX" ? (gen - 20) : -15);
    return score >= 85 ? 3 : score >= 65 ? 2 : score >= 40 ? 1 : 0;
  }
  m = n.match(/RX ?(\d)(\d)\d\d/);
  if (m) { const score = +m[2] * 10 + (+m[1] - 6) * 10; return score >= 85 ? 3 : score >= 60 ? 2 : score >= 40 ? 1 : 0; }
  return vram >= 12 ? 2 : vram >= 6 ? 1 : 0;
}

export function quality(gpu: string, s: Specs, goal: string, offset = 0) {
  const power = score(gpu);
  let level = power === undefined ? tier(gpu, s.vram) : power >= 200 ? 3 : power >= 125 ? 2 : power >= 80 ? 1 : 0;
  level += offset;
  if (s.height > 1100) level--;
  if (s.height > 1600) level--;
  if (+goal >= 100) level--;
  if (goal === "beauty") level++;
  return Math.max(0, Math.min(3, level));
}

export function advise(game: string, gpu: string, s: Specs, goal: string, offset = 0) {
  const level = quality(gpu, s, goal, offset);
  const q = presets[level];
  const textures = presets[s.vram >= 10 ? 3 : s.vram >= 8 ? 2 : s.vram >= 6 ? 1 : 0];
  const up = level === 3 && goal !== "144" ? "выключен или в режиме Quality" : level >= 1 ? "Quality" : "Performance";
  const scale = /RTX/i.test(gpu) ? `DLSS: ${up}` : /\bArc\b/i.test(gpu) ? `XeSS: ${up} (если нет, FSR)` : `FSR: ${up}`;
  const rt = level === 3 && goal !== "144" ? "можно включить" : "выключить";
  const g = game.toLowerCase();
  let list: string[];
  if (g.includes("counter-strike")) list = [`Global Shadow Quality: ${level ? "High" : "Low"}`, `Model / Texture Detail: ${textures === "Низкие" ? "Low" : "Medium или High"}`, `Multisampling Anti-Aliasing: ${level >= 2 ? "4x MSAA" : "2x MSAA"}`, `Particle Detail и Ambient Occlusion: ${level >= 2 ? "Medium" : "Low / выключить"}`, `FidelityFX Super Resolution: ${level ? "выключен" : "Quality"}`, "NVIDIA Reflex: включить, если есть"];
  else if (g.includes("dying light 2")) list = [`Общее качество: ${q}`, `Трассировка лучей: ${rt}`, scale, `Тени: ${presets[Math.max(0, level - 1)]}`, `Качество текстур: ${textures}`, "Размытие в движении: по вкусу"];
  else if (g.includes("far cry 6")) list = [`Общий пресет: ${q}`, `HD-пакет текстур: ${s.vram >= 12 ? "можно" : "не ставить, нужно много видеопамяти"}`, `DXR Reflections и Shadows: ${rt}`, `FidelityFX Super Resolution: ${up}`, `Volumetric Fog и Shadows: ${presets[Math.max(0, level - 1)]}`];
  else list = [`Общий пресет: ${q}`, `Текстуры: ${textures}`, `Тени: ${presets[Math.max(0, level - 1)]} (сильнее всего влияют на FPS)`, `Трассировка лучей: ${rt}`, scale];
  const low = presets[Math.max(0, level - 1)];
  const more = g.includes("counter-strike") ? ["Режим экрана: полноэкранный", "Разрешение: родное для монитора", "Boost Player Contrast: включить", "Wait for Vertical Sync: выключить", "Размытие и лишние эффекты: выключить"] : [
    "— Изображение —", "Режим экрана: полноэкранный или «без рамки» для оверлея", `Разрешение: ${s.width}×${s.height}`, "Размытие в движении: выключить", "Глубина резкости и хроматическая аберрация: по вкусу, обычно выключить",
    "— Качество —", `Дальность прорисовки: ${q}`, `Растительность и толпа: ${low}`, `Эффекты и частицы: ${q}`, `Отражения: ${low}`, `Объёмный туман и облака: ${low}`, `Фоновое затенение (AO): ${level >= 2 ? "HBAO+ или выше" : "SSAO"}`, `Анизотропная фильтрация: ${level ? "16x" : "8x"}`, `Сглаживание: ${/RTX/i.test(gpu) ? "DLAA или TAA" : "TAA"}`,
    "— Плавность —", /RTX [45]/i.test(gpu) ? "Генерация кадров: включать в одиночных играх при базе от 60 FPS" : "Генерация кадров: по возможности не включать", "NVIDIA Reflex или Anti-Lag: включить", "Вертикальная синхронизация: выключить при G-Sync/FreeSync с ограничением FPS"];
  return [...list, ...more, `Ограничение FPS: ${+goal >= 100 ? Math.min(s.hz, +goal) : Math.min(s.hz, 60)} или вертикальная синхронизация`];
}

function Advisor() {
  const [games, setGames] = useState<[number, string][]>([]);
  const [id, setId] = useState(0);
  const [specs, setSpecs] = useState<Specs | null>(null);
  const [gpu, setGpu] = useState("");
  const [goal, setGoal] = useState("60");
  const [all, setAll] = useState(false);
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<[number, number, number][]>([]);
  useEffect(() => {
    invoke<[number, string][]>("list").then((g) => { setGames(g); const want = Number(localStorage.getItem("optGame")); localStorage.removeItem("optGame"); if (g[0]) setId(g.some((x) => x[0] === want) ? want : g[0][0]); });
    invoke<Specs>("specs").then(setSpecs);
    invoke<string | null>("gpu_name").then((n) => setGpu(n ?? ""));
  }, []);
  useEffect(() => { setGoal(localStorage.getItem(`goal-${id}`) ?? "60"); setAll(false); }, [id]);
  useEffect(() => { if (id) invoke<[string, [number, number, number][]]>("sessions", { id }).then(([n, h]) => { setNote(n); setHistory(h); }); }, [id]);
  const game = games.find((g) => g[0] === id);
  const fps = history[0]?.[1], aim = +goal || 60;
  const offset = !fps ? 0 : fps < aim * 0.9 ? -1 : fps > aim * 1.6 ? 1 : 0;
  const [msg, setMsg] = useState("");
  const apply = async (cmd: string, args: Record<string, unknown>, ok: string) => { try { await invoke(cmd, args); setMsg(ok); } catch (e) { setMsg(String(e)); } };
  if (!specs) return <p>Определяю ваш ПК…</p>;
  const target = +goal || 60;
  return (
    <section className="panel">
      <p>{specs.cpu && `${specs.cpu} · `}{gpu || "Видеокарта не определена"} · VRAM {specs.vram || "?"} ГБ · RAM {specs.ram} ГБ · {specs.width}×{specs.height}, {specs.hz} Гц</p>
      <div className="bar">
        <select aria-label="Игра" value={id} onChange={(e) => setId(+e.target.value)}>{games.map((g) => <option key={g[0]} value={g[0]}>{g[1]}</option>)}</select>
        {[["60", "60 FPS"], ["144", "144 FPS"], ...(specs.hz > 150 ? [[String(specs.hz), `${specs.hz} FPS`]] : []), ["beauty", "Красивая картинка"]].map(([k, n]) => <button key={k} className="chip" aria-pressed={goal === k} onClick={() => { setGoal(k); localStorage.setItem(`goal-${id}`, k); }}>{n}</button>)}
      </div>
      {game ? <>
        <AiMode key={id} id={id} game={game[1]} specs={specs} gpu={gpu} fps={fps} goal={goal} />
        <Requirements id={id} specs={specs} gpu={gpu} />
        <h2>Наши советы</h2>
        {offset !== 0 && <p>Уровень {offset < 0 ? "понижен" : "повышен"}: в последнем сеансе было {fps} FPS.</p>}
        <ul className="tips">{advise(game[1], gpu, specs, goal, offset).slice(0, all ? undefined : 3).map((t) => t.startsWith("—") ? <h2 key={t}>{t.replace(/—/g, "").trim()}</h2> : <li key={t}>{t}</li>)}</ul>
        <button className="chip" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Только главное" : "Все советы"}</button>
        <p>Это расчётная прикидка. Выставьте в игре и проверьте FPS.</p>
        {history.length > 0 && <>
          <h2>Ваш реальный FPS</h2>
          {history.length > 1 && <p className="trend"><b>Было {history[1][1]} → стало {history[0][1]} FPS</b> ({history[0][1] >= history[1][1] ? "+" : ""}{history[0][1] - history[1][1]})</p>}
          {history.map(([at, avg, low]) => <p key={at}>{new Date(at * 1000).toLocaleString()}: средний {avg}, минимум {low}</p>)}
          {history[0][1] < target * 0.9 && <p role="status">До цели не хватает. Снизьте тени, затем включите или усильте DLSS / FSR.</p>}
        </>}
        {game[1].toLowerCase().includes("counter-strike") && <div className="bar">
          <button className="primary" onClick={() => { const level = quality(gpu, specs, goal, offset); apply("cs2_apply", { level, vram: specs.vram }, "Настройки CS2 применены. Прежние сохранены"); }}>Применить в CS2</button>
          <button className="chip" onClick={() => apply("cs2_restore", {}, "Прежние настройки возвращены")}>Вернуть мои</button>
        </div>}
        <Notice text={msg} />
      </> : <p>Сначала добавьте игру в библиотеку.</p>}
    </section>
  );
}

const stored = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem("before") ?? "{}"); } catch { return {}; } };

function Driver() {
  const [v, setV] = useState<[string, string] | null>(null);
  useEffect(() => { invoke<[string, string] | null>("driver").then(setV).catch(() => {}); }, []);
  if (!v) return null;
  const newer = v[1] !== "" && parseFloat(v[1]) > parseFloat(v[0]);
  return (
    <div className="bar head">
      <span><strong>{v[1] && !newer ? "✓ " : ""}Драйвер NVIDIA</strong><br />Ваш: {v[0]} · {v[1] ? `актуальный: ${v[1]}` : "актуальную версию узнать не удалось"}</span>
      {(newer || !v[1]) && <button className="act" onClick={() => invoke("pc_fix", { id: "driver", value: "nvidia" })}>{newer ? "Скачать новый" : "Открыть сайт NVIDIA"}</button>}
    </div>
  );
}

// таймер живёт вне компонента: переход на другую вкладку не отменяет откат
let hzTimer: number | undefined;
let hzReverted = () => {};

function PcCheck() {
  const [list, setList] = useState<Check[]>([]);
  const [before, setBefore] = useState(stored);
  const [confirm, setConfirm] = useState(() => hzTimer !== undefined);
  const [message, setMessage] = useState("");
  const load = () => invoke<Check[]>("pc_check").then(setList);
  useEffect(() => { load(); }, []);
  const keep = (next: Record<string, string>) => { setBefore(next); localStorage.setItem("before", JSON.stringify(next)); };
  const apply = async (id: string, value: string) => {
    try { setMessage(""); await invoke("pc_fix", { id, value }); await load(); return true; }
    catch (e) { setMessage(String(e)); return false; }
  };
  // новая частота возвращается сама, если её не подтвердили за 15 секунд
  useEffect(() => { hzReverted = () => { setConfirm(false); load(); }; return () => { hzReverted = () => {}; }; }, []);
  const startRevert = (old: string) => {
    clearTimeout(hzTimer);
    hzTimer = window.setTimeout(() => { hzTimer = undefined; invoke("pc_fix", { id: "hz", value: old }).finally(() => hzReverted()); }, 15000);
    setConfirm(true);
  };
  const keepHz = () => { clearTimeout(hzTimer); hzTimer = undefined; setConfirm(false); };
  const fix = async (c: Check, done: Record<string, string>) => {
    if (!(await apply(c.id, c.target)) || c.id === "driver") return done;
    const next = { ...done, [c.id]: c.value };
    keep(next);
    if (c.id === "hz") startRevert(c.value);
    return next;
  };
  const checks = list.filter((c) => c.id !== "driver");
  const bad = checks.filter((c) => !c.ok);
  // частота последней: на её подтверждение идёт отсчёт
  const fixAll = async () => {
    let done = before;
    for (const c of [...bad].sort((a, b) => Number(a.id === "hz") - Number(b.id === "hz"))) done = await fix(c, done);
  };
  return (
    <section className="panel">
      <Notice text={message} />
      {confirm && <div className="bar"><strong>Картинка в порядке? Через 15 секунд верну как было.</strong><button className="primary" onClick={keepHz}>Оставить</button></div>}
      {checks.length > 0 && <div className="bar head"><h2>{checks.length - bad.length} из {checks.length} в порядке</h2>{bad.length > 1 && <button className="primary" onClick={fixAll}>Исправить всё</button>}</div>}
      <Driver />
      {[...list].sort((a, b) => Number(a.ok) - Number(b.ok)).map((c) => (
        <div key={c.id} className="bar head">
          <span><strong>{c.ok ? "✓ " : ""}{c.title}</strong><br />{c.current}{c.id === "hz" && !c.ok && `, можно ${c.target} Гц`}</span>
          <span className="bar">
            {(!c.ok || c.id === "driver") && <button className="act" onClick={() => fix(c, before)}>{c.button}</button>}
            {before[c.id] && before[c.id] !== c.value && <button onClick={() => apply(c.id, before[c.id])}>Вернуть как было</button>}
          </span>
        </div>
      ))}
    </section>
  );
}

function GameMode() {
  const [apps, setApps] = useState<[string, number][]>([]);
  const [boost, setBoost] = useState<Boost | null>(null);
  const [query, setQuery] = useState("");
  const load = () => invoke<[string, number][]>("apps").then(setApps);
  useEffect(() => { load(); invoke<Boost>("get_boost").then(setBoost); }, []);
  if (!boost) return null;
  const save = (b: Boost) => { setBoost(b); invoke("set_boost", { boost: b }); };
  const names = [...new Set([...boost.apps, ...apps.map((a) => a[0])])].filter((n) => n.toLowerCase().includes(query.trim().toLowerCase()));
  const freed = apps.filter((a) => boost.apps.includes(a[0])).reduce((sum, a) => sum + a[1], 0);
  return (
    <section className="panel">
      <p>Отмеченные программы закроются при запуске игры из KoHanPlay.</p>
      <label className="check"><input type="checkbox" checked={boost.reopen} onChange={(e) => save({ ...boost, reopen: e.target.checked })} />Открыть их снова после игры</label>
      <label className="check"><input type="checkbox" checked={boost.force} onChange={(e) => save({ ...boost, force: e.target.checked })} />Закрывать принудительно (можно потерять несохранённое)</label>
      <button className="act" onClick={load}>Обновить список</button>
      <p><b>Отмечено: {boost.apps.length}</b>, освободится около {freed} МБ</p>
      <input className="search" aria-label="Поиск программы" placeholder="Поиск программы" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="found">{names.map((n) => <label key={n} className="check"><input type="checkbox" checked={boost.apps.includes(n)} onChange={(e) => save({ ...boost, apps: e.target.checked ? [...boost.apps, n] : boost.apps.filter((x) => x !== n) })} />{n} {apps.find((a) => a[0] === n)?.[1] ?? "—"} МБ</label>)}</div>
    </section>
  );
}

export function Optimize() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <div className="bar">{["Настройки игр", "Проверка ПК", "Игровой режим"].map((n, i) => <button key={n} className="chip" aria-pressed={tab === i} onClick={() => setTab(i)}>{n}</button>)}</div>
      {tab === 0 ? <Advisor /> : tab === 1 ? <PcCheck /> : <GameMode />}
    </>
  );
}
