import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type Specs = { vram: number; ram: number; width: number; height: number; hz: number };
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

export function advise(game: string, gpu: string, s: Specs, goal: string) {
  let level = tier(gpu, s.vram);
  if (s.height > 1100) level--;
  if (s.height > 1600) level--;
  if (goal === "144") level--;
  if (goal === "beauty") level++;
  level = Math.max(0, Math.min(3, level));
  const q = presets[level];
  const textures = presets[s.vram >= 10 ? 3 : s.vram >= 8 ? 2 : s.vram >= 6 ? 1 : 0];
  const up = level === 3 && goal !== "144" ? "выключен или в режиме Quality" : level >= 1 ? "Quality" : "Performance";
  const scale = /RTX/i.test(gpu) ? `DLSS: ${up}` : `FSR: ${up}`;
  const rt = level === 3 && goal !== "144" ? "можно включить" : "выключить";
  const g = game.toLowerCase();
  let list: string[];
  if (g.includes("counter-strike")) list = [`Global Shadow Quality: ${level ? "High" : "Low"}`, `Model / Texture Detail: ${textures === "Низкие" ? "Low" : "Medium или High"}`, `Multisampling Anti-Aliasing: ${level >= 2 ? "4x MSAA" : "2x MSAA"}`, `Particle Detail и Ambient Occlusion: ${level >= 2 ? "Medium" : "Low / выключить"}`, `FidelityFX Super Resolution: ${level ? "выключен" : "Quality"}`, "NVIDIA Reflex: включить, если есть"];
  else if (g.includes("dying light 2")) list = [`Общее качество: ${q}`, `Трассировка лучей: ${rt}`, scale, `Тени: ${presets[Math.max(0, level - 1)]}`, `Качество текстур: ${textures}`, "Размытие в движении: по вкусу"];
  else if (g.includes("far cry 6")) list = [`Общий пресет: ${q}`, `HD-пакет текстур: ${s.vram >= 12 ? "можно" : "не ставить, нужно много видеопамяти"}`, `DXR Reflections и Shadows: ${rt}`, `FidelityFX Super Resolution: ${up}`, `Volumetric Fog и Shadows: ${presets[Math.max(0, level - 1)]}`];
  else list = [`Общий пресет: ${q}`, `Текстуры: ${textures}`, `Тени: ${presets[Math.max(0, level - 1)]} (сильнее всего влияют на FPS)`, `Трассировка лучей: ${rt}`, scale];
  return [...list, `Ограничение FPS: ${goal === "144" ? Math.min(s.hz, 144) : Math.min(s.hz, 60)} или вертикальная синхронизация`];
}

function Advisor() {
  const [games, setGames] = useState<[number, string][]>([]);
  const [id, setId] = useState(0);
  const [specs, setSpecs] = useState<Specs | null>(null);
  const [gpu, setGpu] = useState("");
  const [goal, setGoal] = useState("60");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<[number, number, number][]>([]);
  useEffect(() => {
    invoke<[number, string][]>("list").then((g) => { setGames(g); if (g[0]) setId(g[0][0]); });
    invoke<Specs>("specs").then(setSpecs);
    invoke<string | null>("gpu_name").then((n) => setGpu(n ?? ""));
  }, []);
  useEffect(() => { if (id) invoke<[string, [number, number, number][]]>("sessions", { id }).then(([n, h]) => { setNote(n); setHistory(h); }); }, [id]);
  const game = games.find((g) => g[0] === id);
  if (!specs) return <p>Определяю ваш ПК…</p>;
  const target = goal === "144" ? 144 : 60;
  return (
    <section className="panel">
      <p>{gpu || "Видеокарта не определена"} · VRAM {specs.vram || "?"} ГБ · RAM {specs.ram} ГБ · {specs.width}×{specs.height}, {specs.hz} Гц</p>
      <div className="bar">
        <select aria-label="Игра" value={id} onChange={(e) => setId(+e.target.value)}>{games.map((g) => <option key={g[0]} value={g[0]}>{g[1]}</option>)}</select>
        {[["60", "60 FPS"], ["144", "144 FPS"], ["beauty", "Красивая картинка"]].map(([k, n]) => <button key={k} className="chip" aria-pressed={goal === k} onClick={() => setGoal(k)}>{n}</button>)}
      </div>
      {game ? <>
        <ul>{advise(game[1], gpu, specs, goal).map((t) => <li key={t}>{t}</li>)}</ul>
        <p>Это расчётная прикидка. Выставьте в игре и проверьте FPS.</p>
        {history.length > 0 && <>
          <h2>Ваш реальный FPS</h2>
          {history.map(([at, avg, low]) => <p key={at}>{new Date(at * 1000).toLocaleString()}: средний {avg}, минимум {low}</p>)}
          {history[0][1] < target * 0.9 && <p role="status">До цели не хватает. Снизьте тени, затем включите или усильте DLSS / FSR.</p>}
        </>}
        <label>Мои настройки<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => invoke("set_note", { id, note })} /></label>
      </> : <p>Сначала добавьте игру в библиотеку.</p>}
    </section>
  );
}

const stored = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem("before") ?? "{}"); } catch { return {}; } };

function PcCheck() {
  const [list, setList] = useState<Check[]>([]);
  const [before, setBefore] = useState(stored);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const load = () => invoke<Check[]>("pc_check").then(setList);
  useEffect(() => { load(); }, []);
  const keep = (next: Record<string, string>) => { setBefore(next); localStorage.setItem("before", JSON.stringify(next)); };
  const apply = async (id: string, value: string) => {
    try { setMessage(""); await invoke("pc_fix", { id, value }); await load(); return true; }
    catch (e) { setMessage(String(e)); return false; }
  };
  // новая частота возвращается сама, если её не подтвердили за 15 секунд
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => { apply("hz", confirm); setConfirm(null); }, 15000);
    return () => clearTimeout(t);
  }, [confirm]);
  return (
    <section className="panel">
      {message && <p role="status">{message}</p>}
      {confirm && <div className="bar"><strong>Картинка в порядке? Через 15 секунд верну как было.</strong><button className="primary" onClick={() => setConfirm(null)}>Оставить</button></div>}
      {list.map((c) => (
        <div key={c.id} className="bar head">
          <span><strong>{c.ok ? "✓ " : ""}{c.title}</strong><br />{c.current}{c.id === "hz" && !c.ok && `, можно ${c.target} Гц`}</span>
          <span className="bar">
            {(!c.ok || c.id === "driver") && <button className="act" onClick={async () => {
              if (await apply(c.id, c.target) && c.id !== "driver") { keep({ ...before, [c.id]: c.value }); if (c.id === "hz") setConfirm(c.value); }
            }}>{c.button}</button>}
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
  const load = () => invoke<[string, number][]>("apps").then(setApps);
  useEffect(() => { load(); invoke<Boost>("get_boost").then(setBoost); }, []);
  if (!boost) return null;
  const save = (b: Boost) => { setBoost(b); invoke("set_boost", { boost: b }); };
  const names = [...new Set([...boost.apps, ...apps.map((a) => a[0])])];
  return (
    <section className="panel">
      <p>Отмеченные программы закроются при запуске игры из KoHanPlay.</p>
      <label className="check"><input type="checkbox" checked={boost.reopen} onChange={(e) => save({ ...boost, reopen: e.target.checked })} />Открыть их снова после игры</label>
      <label className="check"><input type="checkbox" checked={boost.force} onChange={(e) => save({ ...boost, force: e.target.checked })} />Закрывать принудительно (можно потерять несохранённое)</label>
      <button className="act" onClick={load}>Обновить список</button>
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
