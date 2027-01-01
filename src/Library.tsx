import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { GamePage } from "./GamePage";
import { ConfirmButton } from "./Confirm";
import { open } from "@tauri-apps/plugin-dialog";
import { Plus, Search, FolderOpen, Play, CheckSquare } from "lucide-react";

type Game = [id: number, name: string, args: string, kind: string, fav: boolean, seconds: number, last: number, running: boolean, admin: boolean];
type Found = [name: string, target: string, dir: string, likely: boolean];

const source = (k: string) => (k === "steam" ? "Steam" : k === "epic" ? "Epic" : k === "ubisoft" ? "Ubisoft" : k === "ea" ? "EA" : k === "battlenet" ? "Battle.net" : "С диска");
const filters = ["Все", "Steam", "Epic", "Ubisoft", "EA", "Battle.net", "С диска", "Избранное"];

export function Cover({ id, name, version }: { id: number; name: string; version: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { invoke<string | null>("cover", { id }).then(setSrc).catch(() => setSrc(null)); }, [id, version]);
  return src ? <img className="cover" src={src} alt="" /> : <div className="cover letter"><b>{name.slice(0, 1)}</b><span>{name}</span></div>;
}

export function Library({ go }: { go: (page: "optimize" | "remote") => void }) {
  const [games, setGames] = useState<Game[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("Все");
  const [sort, setSort] = useState("recent");
  const [card, setCard] = useState<number | null>(() => { const id = Number(localStorage.getItem("openCard")); localStorage.removeItem("openCard"); return id || null; });
  const [size, setSize] = useState(() => localStorage.getItem("cover") ?? "150");
  const [selected, setSelected] = useState<number | null>(null);
  const [marked, setMarked] = useState<number[] | null>(null);
  const [found, setFound] = useState<(Found & { on?: boolean })[] | null>(null);
  const [checks, setChecks] = useState<boolean[]>([]);
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);

  const load = async () => (await getCurrentWindow().isVisible()) && invoke<Game[]>("list").then(setGames).catch((e) => setMessage(String(e)));
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, []);
  const run = async (cmd: string, args?: Record<string, unknown>) => {
    try { setMessage(""); const r = await invoke(cmd, args); await load(); return r; }
    catch (e) { setMessage(String(e)); }
  };
  const play = (id: number) => { setSelected(id); run("play", { id }); };
  const addExe = async () => {
    const path = await open({ filters: [{ name: "Программы", extensions: ["exe"] }] });
    if (path) run("add", { path });
  };
  const scan = async () => {
    const n = await run("scan");
    if (n !== undefined) setMessage(`Добавлено игр: ${n}`);
  };
  const scanFolder = async () => {
    const path = await open({ directory: true });
    if (!path) return;
    setMessage("Ищу игры…");
    const list = (await run("preview_folder", { path })) as Found[] | undefined;
    if (!list) return;
    if (!list.length) return setMessage("Новых игр не найдено");
    list.sort((a, b) => Number(b[3]) - Number(a[3]));
    setFound(list);
    setChecks(list.map((g) => g[3]));
  };
  const addFound = async () => {
    await run("add_many", { list: found!.filter((_, i) => checks[i]).map((g) => [g[0], g[1], g[2]]) });
    setFound(null);
  };
  const removeMarked = async () => {
    for (const id of marked!) await run("remove", { id });
    setMarked(null);
  };
  const recent = [...games].sort((a, b) => b[6] - a[6]);
  const current = games.find((g) => g[0] === selected) ?? recent[0];
  let shown = games.filter((g) => g[1].toLowerCase().includes(query.toLowerCase()));
  if (filter !== "Все") shown = shown.filter((g) => (filter === "Избранное" ? g[4] : source(g[3]) === filter));
  shown = [...shown].sort((a, b) => (sort === "name" ? a[1].localeCompare(b[1]) : sort === "time" ? b[5] - a[5] : b[6] - a[6]));
  const shownCard = games.find((g) => g[0] === card);
  if (shownCard) return <GamePage go={go} key={shownCard[0]} game={shownCard} cover={<Cover id={shownCard[0]} name={shownCard[1]} version={version} />} back={() => setCard(null)} changed={() => { setVersion((v) => v + 1); load(); }} />;

  return (
    <>
      <input className="search" aria-label="Поиск игр" placeholder="Поиск игр" value={query} onChange={(e) => setQuery(e.target.value)} />
      {message && <p role="status">{message}</p>}
      {found && (
        <section className="panel">
          <h2>Что добавить?</h2>
          <p>Галочками отмечено то, что похоже на игры. Проверьте список.</p>
          <div className="found">{found.map((g, i) => <label className="check" key={g[1]} title={g[1]}><input type="checkbox" checked={checks[i] ?? false} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} />{g[0]}</label>)}</div>
          <div className="bar"><button className="primary" onClick={addFound}>Добавить отмеченные ({checks.filter(Boolean).length})</button><button onClick={() => setFound(null)}>Отмена</button></div>
        </section>
      )}
        <div className="bar">
          {filters.map((f) => <button key={f} className="chip" aria-pressed={f === filter} onClick={() => setFilter(f)}>{f}</button>)}
          <select aria-label="Сортировка" value={sort} onChange={(e) => setSort(e.target.value)}><option value="recent">Сначала недавние</option><option value="name">По названию</option><option value="time">По времени в игре</option></select>
          <label className="size">Размер<input type="range" min={110} max={300} value={size} onChange={(e) => { setSize(e.target.value); localStorage.setItem("cover", e.target.value); }} /></label>
          <button className="chip" onClick={() => setMarked(marked ? null : [])}><CheckSquare size={16} /> {marked ? "Отмена" : "Выбрать"}</button>
          {marked && marked.length > 0 && <ConfirmButton className="primary" label={`Убрать выбранные (${marked.length})`} onConfirm={removeMarked} />}
        </div>
      <div style={{ "--cover": `${size}px` } as React.CSSProperties}>
        <section className="panel">
          <h2>Игры</h2>
          {games.length === 0 && <p>Добавьте игру или найдите установленные.</p>}
          <div className="grid">
            {shown.map((g) => (
              <article key={g[0]} className={marked?.includes(g[0]) || (!marked && g[0] === current?.[0]) ? "on" : ""}>
                <button className="tile" title={g[1]} onClick={() => (marked ? setMarked(marked.includes(g[0]) ? marked.filter((x) => x !== g[0]) : [...marked, g[0]]) : setCard(g[0]))}>
                  <Cover id={g[0]} name={g[1]} version={version} />
                </button>
                {!marked && <button className="go" aria-label={`Играть: ${g[1]}`} disabled={g[7]} onClick={() => play(g[0])}><Play size={16} /></button>}
                <h3>{g[1]}</h3>
              </article>
            ))}
          </div>
        </section>
      </div>
      <div className="quick">
          <button onClick={addExe}><Plus />Добавить игру</button>
          <button onClick={scan}><Search />Найти в лаунчерах</button>
          <button onClick={scanFolder}><FolderOpen />Папка с играми</button>
        </div>
    </>
  );
}
