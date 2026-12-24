import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { t } from "./ru";

type Game = [id: number, name: string, args: string, kind: string, fav: boolean, seconds: number, last: number, running: boolean, admin: boolean];

const time = (s: number) => (s < 60 ? "ещё не играли" : s < 3600 ? `${Math.floor(s / 60)} мин` : `${(s / 3600).toFixed(1)} ч`);

function Cover({ id, name, version }: { id: number; name: string; version: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { invoke<string | null>("cover", { id }).then(setSrc).catch(() => setSrc(null)); }, [id, version]);
  return src ? <img className="cover" src={src} alt="" /> : <div className="cover letter">{name.slice(0, 1)}</div>;
}

export function Library({ home, all }: { home: boolean; all: () => void }) {
  const [games, setGames] = useState<Game[]>([]);
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<{ id: number; name: string; args: string; fav: boolean; admin: boolean; cover: string | null; sure: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);

  const load = () => invoke<Game[]>("list").then(setGames).catch((e) => setMessage(String(e)));
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, []);
  const run = async (cmd: string, args?: Record<string, unknown>) => {
    try { setMessage(""); const r = await invoke(cmd, args); await load(); return r; }
    catch (e) { setMessage(String(e)); }
  };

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
    const n = await run("scan_folder", { path });
    if (n !== undefined) setMessage(`Добавлено игр: ${n}. Лишнее можно убрать через ⋯`);
  };
  const pickCover = async () => {
    const cover = await open({ filters: [{ name: "Картинки", extensions: ["jpg", "jpeg", "png"] }] });
    if (cover && edit) setEdit({ ...edit, cover });
  };

  const found = games.filter((g) => g[1].toLowerCase().includes(query.toLowerCase()));
  const shown = home && !query ? found.slice(0, 6) : found;
  const last = games.reduce<Game | undefined>((a, g) => (!a || g[6] > a[6] ? g : a), undefined);

  return (
    <>
      {!home && <div className="bar">
        <input className="search" placeholder="Поиск игр" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="act" onClick={addExe}>Добавить игру</button>
        <button className="act" onClick={scan}>Steam, Epic, GOG</button>
          <button className="act" onClick={scanFolder}>Папка с играми</button>
      </div>}
      {home && (
        <header className="hero">
          <h1>KoHan<b>Play</b></h1>
          <p>Играйте. Оптимизируйте. Наслаждайтесь.</p>
          {last && <button className="primary" disabled={last[7]} onClick={() => run("play", { id: last[0] })}>▶ {last[7] ? "Запущена: " : "Запустить "}{last[1]}</button>}
          <img src="/girl.jpg" alt="" />
        </header>
      )}
      {message && <p role="status">{message}</p>}
      {edit && (
        <div className="edit">
          <label>Название<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label>Параметры запуска<input value={edit.args} onChange={(e) => setEdit({ ...edit, args: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={edit.admin} onChange={(e) => setEdit({ ...edit, admin: e.target.checked })} />Запускать от администратора</label>
          <div className="bar">
            <button className="act" onClick={pickCover}>{edit.cover ? "Обложка выбрана" : "Выбрать обложку"}</button>
            <button className="act" onClick={async () => { const { sure, ...g } = edit; await run("save", g); setVersion(version + 1); setEdit(null); }}>Сохранить</button>
            <button onClick={() => setEdit(null)}>Отмена</button>
            <button onClick={() => { if (!edit.sure) return setEdit({ ...edit, sure: true }); run("remove", { id: edit.id }); setEdit(null); }}>
              {edit.sure ? "Точно убрать?" : "Убрать из библиотеки"}
            </button>
          </div>
        </div>
      )}
      {home && (
        <div className="quick">
          <button onClick={addExe}>Добавить игру</button>
          <button onClick={scan}>Steam, Epic, GOG</button>
          <button className="act" onClick={scanFolder}>Папка с играми</button>
          <button onClick={all}>Открыть библиотеку</button>
        </div>
      )}
      {games.length === 0 ? (
        <section className="empty"><img src="/emblem.png" alt="" /><h2>{t.empty}</h2><p>Добавьте игру или найдите игры Steam.</p></section>
      ) : (
        <section className="panel">
          <div className="bar head"><h2>{home ? "Моя библиотека" : "Все игры"}</h2>{home && <button onClick={all}>Все игры ({games.length})</button>}</div>
        <div className="grid">
          {shown.map(([id, name, args, , fav, seconds, , running, admin]) => (
            <article key={id}>
              <Cover id={id} name={name} version={version} />
              <h3 title={name}>{name}</h3>
              <p>{time(seconds)}</p>
              <div className="bar">
                <button className="act" disabled={running} onClick={() => run("play", { id })}>{running ? "Запущена" : "Играть"}</button>
                <button aria-label="Избранное" aria-pressed={fav} onClick={() => run("save", { id, name, args, fav: !fav, admin, cover: null })}>{fav ? "★" : "☆"}</button>
                <button aria-label="Изменить" onClick={() => setEdit({ id, name, args, fav, admin, cover: null, sure: false })}>⋯</button>
              </div>
            </article>
          ))}
        </div>
        </section>
      )}
    </>
  );
}
