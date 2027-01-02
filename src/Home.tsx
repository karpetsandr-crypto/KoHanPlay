import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MoreHorizontal, Play, Plus } from "lucide-react";
import { ConfirmButton } from "./Confirm";
import { Week, Session } from "./Stats";
import { Cover } from "./Library";
import { rows } from "./Requirements";
import type { Game } from "./GamePage";
import type { Specs } from "./Optimize";
import { Notice } from "./Notice";

const hours = (s: number) => (s < 60 ? "ещё не играли" : s < 3600 ? `${Math.round(s / 60)} мин` : `${(s / 3600).toFixed(1)} ч`);
const ago = (t: number) => { if (!t) return ""; const d = Math.floor((Date.now() / 1000 - t) / 86400); return d < 1 ? "сегодня" : d === 1 ? "вчера" : `${d} дн. назад`; };
export const blocks: [string, string][] = [["girl", "Девушка на баннере вместо арта игры"], ["recent", "Ряд «Недавние»"], ["favorites", "Ряд «Избранное»"], ["stats", "Статистика"]];
export const shown = (key: string) => (localStorage.getItem(`home-${key}`) ?? (key === "girl" ? "0" : "1")) === "1";

export function Home({ openGame, toLibrary }: { openGame: (id: number) => void; toLibrary: () => void }) {
  const [games, setGames] = useState<Game[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [list, setList] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; game: Game } | null>(null);
  // null: арт ещё грузится; пустая строка: арта у игры нет
  const [art, setArt] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [days, setDays] = useState<number[]>([]);
  const [fit, setFit] = useState<boolean | null>(null);
  const [week, setWeek] = useState<[string, number][]>([]);
  const [session, setSession] = useState<[string, string] | null>(null);
  const [msg, setMsg] = useState("");
  const specs = useRef<[Specs, string] | null>(null);

  const load = async () => (await getCurrentWindow().isVisible()) && invoke<Game[]>("list").then(setGames).catch((e) => setMsg(String(e)));
  useEffect(() => { load(); const i = setInterval(load, 3000); const close = () => { setMenu(null); setList(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("click", close); addEventListener("keydown", esc);
    return () => { clearInterval(i); removeEventListener("click", close); removeEventListener("keydown", esc); };
  }, []);
  const recent = [...games].sort((a, b) => b[6] - a[6]);
  const favorites = games.filter((g) => g[4]);
  const current = games.find((g) => g[0] === selected) ?? recent[0];

  useEffect(() => {
    setArt(null); setFit(null);
    if (!current) return;
    let live = true;
    (async () => {
      const info = await invoke<{ hero?: string; back?: string; min?: string } | null>("details", { id: current[0] }).catch(() => null);
      if (!live) return;
      if (!info) return setArt("");
      // крупный арт есть не у всех игр, тогда берём обычную картинку
      const big = new Image();
      big.onload = () => live && setArt(info.hero!);
      big.onerror = () => live && setArt(info.back ?? "");
      if (info.hero) big.src = info.hero; else setArt(info.back ?? "");
      specs.current ??= [await invoke<Specs>("specs"), (await invoke<string | null>("gpu_name")) ?? ""];
      if (!live || !info.min) return;
      const checked = rows(info.min, specs.current[0], specs.current[1]).filter((r) => r.ok !== null);
      if (checked.length) setFit(checked.every((r) => r.ok));
    })();
    return () => { live = false; };
  }, [current?.[0]]);
  useEffect(() => {
    invoke<[string, number][]>("week").then(setWeek).catch(() => {});
    invoke<number[]>("days").then(setDays).catch(() => {});
    invoke<[string, string][]>("reports").then((r) => setSession(r[0] ?? null)).catch(() => {});
  }, [games.length, current?.[6]]);

  const act = async (cmd: string, args: Record<string, unknown>) => { try { setMsg(""); await invoke(cmd, args); load(); } catch (e) { setMsg(String(e)); } };
  const play = (id: number) => { setSelected(id); act("play", { id }); };
    const top: [string, number][] = week.length ? week.slice(0, 4) : [...games].filter((g) => g[5] >= 60).sort((a, b) => b[5] - a[5]).slice(0, 4).map((g) => [g[1], g[5]]);
  const girl = shown("girl") || !current || art === "";
  const found = games.filter((g) => g[1].toLowerCase().includes(query.trim().toLowerCase()));
  const openMenu = (game: Game, x: number, y: number) => { setList(false); setMenu({ game, x, y }); };

  const row = (title: string, items: Game[], add: boolean, limit = 12) => (
    <section className="panel fade">
      <div className="bar head"><h2>{title}</h2><button onClick={toLibrary}>Все игры ({games.length}) →</button></div>
      <div className="shelf">
        {items.slice(0, limit).map((g) => (
          <article key={g[0]} onContextMenu={(e) => { e.preventDefault(); openMenu(g, e.clientX, e.clientY); }}>
            <button className="more" aria-label={`Меню: ${g[1]}`} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenu(g, r.left, r.bottom + 4); }}><MoreHorizontal size={16} /></button>
            <button className="tile" title={g[1]} onClick={() => openGame(g[0])}><Cover id={g[0]} name={g[1]} version={0} /></button>
            <button className="go" aria-label={`Играть: ${g[1]}`} disabled={g[7]} onClick={() => play(g[0])}><Play size={16} /></button>
            <h3>{g[1]}</h3>
          </article>
        ))}
        {add && <article><button className="add" onClick={toLibrary}><Plus size={34} />Добавить игру</button></article>}
      </div>
    </section>
  );

  return (
    <>
      <Notice text={msg} />
      {games.length > 0 && <input className="search" aria-label="Поиск игр" placeholder="Поиск игр" value={query} onChange={(e) => setQuery(e.target.value)} />}
      {query.trim() && (found.length ? row("Найдено", found, false, found.length) : <section className="panel"><p>Ничего не нашлось.</p></section>)}
      <header className="hero2 fade">
        {(girl || art) && <img key={girl ? "girl" : art} className={girl ? "girl" : "art"} src={girl ? "/girl.jpg" : art!} alt="" />}
        <p>{!current ? "Играйте. Оптимизируйте. Наслаждайтесь." : current[6] > 0 ? "Продолжить играть" : "Начать играть"}</p>
        <h1>{current ? current[1] : <>KoHan<b>Play</b></>}</h1>
        {current && <div className="meta"><span>В игре: {hours(current[5])}</span>{current[6] > 0 && <span>запускали: {ago(current[6])}</span>}{fit !== null && <span className={fit ? "yes" : "no"}>{fit ? "✓ ПК подходит" : "✗ ПК слабее минимума"}</span>}</div>}
        {current && (
          <div className="split-button">
            <button className="primary" disabled={current[7]} onClick={() => play(current[0])}>▶ {current[7] ? "Запущена" : "Играть"}</button>
            <button className="primary" aria-label="Выбрать другую игру" aria-expanded={list} onClick={(e) => { e.stopPropagation(); setMenu(null); setList(!list); }}>▼</button>
            <button className="chip" onClick={() => openGame(current[0])}>Об игре</button>
          </div>
        )}
        {list && <div className="pick">{[...new Set([...recent.slice(0, 5), ...favorites])].map((g) => <button key={g[0]} onClick={() => { setSelected(g[0]); setList(false); }}>{g[4] ? "★ " : ""}{g[1]}</button>)}</div>}
      </header>
      {!games.length && <section className="panel"><p>Добавьте игры в «Библиотеке».</p><button className="primary" onClick={toLibrary}>Открыть библиотеку</button></section>}
      {!query.trim() && games.length > 0 && shown("recent") && row("Недавние", recent, true)}
      {!query.trim() && favorites.length > 0 && shown("favorites") && row("Избранное", favorites, false)}
      {games.length > 0 && shown("stats") && (
        <section className="panel fade">
          <Week days={days} />
          {session && <Session name={session[0]} report={session[1]} />}
          {!top.length && <p>Появится после первой игры.</p>}
          {!week.length && top.length > 0 && <p>За всё время:</p>}
          {top.map(([n, s]) => <div key={n}><div className="bar head"><span>{n}</span><span>{hours(s)}</span></div><div className="meter" style={{ width: `${(s / top[0][1]) * 100}%` }} /></div>)}
        </section>
      )}
      {menu && (
        <div className="context" style={{ left: Math.min(menu.x, innerWidth - 220), top: Math.min(menu.y, innerHeight - 220) }}>
          <button autoFocus disabled={menu.game[7]} onClick={() => play(menu.game[0])}>Играть</button>
          <button onClick={() => act("open_folder", { id: menu.game[0] })}>Папка игры</button>
          <button onClick={() => openGame(menu.game[0])}>Переименовать и настройки</button>
          <button onClick={() => { const g = menu.game; act("save", { id: g[0], name: g[1], args: g[2], fav: !g[4], admin: g[8], cover: null }); }}>{menu.game[4] ? "Убрать из избранного" : "В избранное"}</button>
          <ConfirmButton key={menu.game[0]} label="Убрать из библиотеки" onConfirm={() => { act("remove", { id: menu.game[0] }); setMenu(null); }} />
        </div>
      )}
    </>
  );
}
