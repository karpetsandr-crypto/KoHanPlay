// режим «с дивана»: крупный полноэкранный интерфейс для телевизора и геймпада
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Notice } from "./Notice";
import type { Game } from "./GamePage";
import { Cover } from "./Library";

export const toggleCouch = () => dispatchEvent(new Event("couch"));
const auto = () => { try { return localStorage.getItem("couchStart") === "1"; } catch { return false; } };

export function Couch() {
  const [open, setOpen] = useState(auto);
  const [games, setGames] = useState<Game[]>([]);
  const [focus, setFocus] = useState<Game | null>(null);
  const [art, setArt] = useState<{ id: number; src: string; soft: boolean } | null>(null);
  const [time, setTime] = useState(new Date());
  const [msg, setMsg] = useState("");
  const load = () => invoke<Game[]>("list").then(setGames).catch((e) => setMsg(String(e)));

  useEffect(() => {
    const f = () => setOpen((v) => !v);
    const key = (e: KeyboardEvent) => { if (e.key === "F11") { e.preventDefault(); f(); } };
    addEventListener("couch", f);
    addEventListener("keydown", key);
    return () => { removeEventListener("couch", f); removeEventListener("keydown", key); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const win = getCurrentWindow();
    win.setFullscreen(true).catch(() => {});
    load();
    const i = setInterval(() => { load(); setTime(new Date()); }, 5000);
    const first = setTimeout(() => document.querySelector<HTMLElement>(".couch .tv")?.focus(), 300);
    return () => { clearInterval(i); clearTimeout(first); setMsg(""); win.setFullscreen(false).catch(() => {}); };
  }, [open]);

  // фон выбранной игры: с задержкой, чтобы не грузить при быстром пролистывании
  useEffect(() => {
    if (!focus) return;
    const id = focus[0];
    let alive = true;
    const t = setTimeout(async () => {
      const info = await invoke<{ back: string; shots: string[] } | null>("details", { id }).catch(() => null);
      const wide = info?.back || info?.shots[0];
      const src = wide || (await invoke<string | null>("cover", { id }).catch(() => null));
      if (alive) setArt(src ? { id, src, soft: !wide } : null);
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [focus?.[0]]);

  if (!open) return null;
  const play = async (g: Game) => {
    if (g[7]) return setMsg(`${g[1]} уже запущена`);
    setMsg(`Запускаю ${g[1]}…`);
    try { await invoke("play", { id: g[0] }); await load(); setTimeout(() => setMsg(""), 4000); } catch (e) { setMsg(String(e)); }
  };
  const row = (title: string, list: Game[]) => list.length > 0 && (
    <section key={title}>
      <h2>{title}</h2>
      <div className="tvrow">
        {list.map((g) => (
          <button key={g[0]} className="tv" aria-label={g[1]} onFocus={() => setFocus(g)} onMouseEnter={(e) => e.currentTarget.focus()} onClick={() => play(g)}>
            <Cover id={g[0]} name={g[1]} version={0} />
            {g[7] && <i>Запущена</i>}
          </button>
        ))}
      </div>
    </section>
  );
  return (
    <div className="couch">
      {art && <img key={art.id} className={art.soft ? "tvback soft" : "tvback"} src={art.src} alt="" onError={(e) => (e.currentTarget.hidden = true)} />}
      <header>
        <span className="tvname">KoHan<b>Play</b></span>
        <span>{time.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}</span>
        <button className="chip exit" onClick={toggleCouch}>Выйти</button>
      </header>
      <div className="tvinfo">
        <h1>{focus?.[1] ?? ""}</h1>
        {focus && <p>{focus[5] < 60 ? "Ещё не играли" : `В игре ${(focus[5] / 3600).toFixed(1)} ч`}</p>}
        <Notice text={msg} />
      </div>
      <div className="tvrows">
        {row("Недавние", games.filter((g) => g[6] > 0).sort((a, b) => b[6] - a[6]).slice(0, 12))}
        {row("Избранное", games.filter((g) => g[4]))}
        {row("Все игры", games)}
        {!games.length && <p>Игр пока нет. Добавьте их в «Библиотеке».</p>}
      </div>
      <footer>A — играть · B — выйти · Start — открыть и закрыть этот режим · F11 на клавиатуре</footer>
    </div>
  );
}
