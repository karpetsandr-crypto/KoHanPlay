import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { advise, Specs } from "./Optimize";
import { AiMode } from "./Ai";
import { Requirements } from "./Requirements";
import { ConfirmButton } from "./Confirm";
import { History, Profile } from "./Profile";

export type Game = [id: number, name: string, args: string, kind: string, fav: boolean, seconds: number, last: number, running: boolean, admin: boolean];
type Info = { text: string; genres: string[]; date: string; shots: string[]; back: string };

export function GamePage({ game, cover, back, changed, go }: { go: (page: "optimize") => void; game: Game; cover: React.ReactNode; back: () => void; changed: () => void }) {
  const [id, name, args, , fav, seconds, , running, admin] = game;
  const [info, setInfo] = useState<Info | null>(null);
  const [title, setTitle] = useState(name);
  const [params, setParams] = useState(args);
  const [tips, setTips] = useState<string[]>([]);
  const [pc, setPc] = useState<[Specs, string] | null>(null);
  const [note, setNote] = useState("");
  const [places, setPlaces] = useState<string[] | null>(null);
  const [big, setBig] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [copies, setCopies] = useState<number[]>([]);
  const [found, setFound] = useState<[string, string][] | null>(null);
  useEffect(() => {
    setInfo(null);
    invoke<Info | null>("details", { id }).then(setInfo).catch((e) => setMsg(String(e)));
    invoke<[string]>("sessions", { id }).then((r) => setNote(r[0]));
    Promise.all([invoke<Specs>("specs"), invoke<string | null>("gpu_name")]).then(([s, g]) => { setPc([s, g ?? ""]); setTips(advise(name, g ?? "", s, "60")); }).catch(() => {});
  }, [id, name]);
  useEffect(() => { invoke<number[]>("save_copies", { id }).then(setCopies).catch(() => {}); }, [id, running, msg]);
  const act = async (cmd: string, a: Record<string, unknown>, ok: (r: unknown) => string) => {
    try { setMsg("Выполняю…"); const r = await invoke(cmd, a); setMsg(ok(r)); changed(); } catch (e) { setMsg(String(e)); }
  };
  const update = (part: object) => act("save", { id, name, args, fav, admin, cover: null, ...part }, () => "Сохранено");
  const filters = [{ name: "Сохранения", extensions: ["zip"] }];
  const exportSaves = async () => {
    const path = await save({ defaultPath: `${name.replace(/[\\/:*?"<>|]/g, "")} - saves.zip`, filters });
    if (path) act("saves_export", { id, path }, (n) => `Сохранено файлов: ${n}`);
  };
  const importSaves = async () => {
    const path = await open({ filters });
    if (path) act("saves_import", { id, path }, (n) => `Восстановлено файлов: ${n}. Копия прежних (если они были) лежит в папке данных`);
  };
  const pickDir = async () => {
    const path = await open({ directory: true });
    if (path) { await invoke("set_save_dir", { id, path }); setPlaces([String(path)]); }
  };
  return (
    <>
      <button className="chip" onClick={back}>← Назад</button>
      <header className="gamehead" style={info?.back ? { backgroundImage: `linear-gradient(90deg,#0b0b26 35%,#0b0b2699),url(${info.back})` } : undefined}>
        {cover}
        <div>
          <h1>{name}</h1>
          {info && <p>{info.genres.join(", ")} · {info.date}</p>}
          <p>В игре: {seconds < 60 ? "ещё не играли" : `${(seconds / 3600).toFixed(1)} ч`}</p>
          <div className="bar">
            <button className="primary" disabled={running} onClick={() => act("play", { id }, () => "")}>▶ {running ? "Запущена" : "Играть"}</button>
            {running && <ConfirmButton className="chip" label="Закрыть игру" onConfirm={() => act("stop", { id }, () => "Игра закрыта")} />}
            <button className="chip" aria-pressed={fav} onClick={() => update({ fav: !fav })}>★ Избранное</button>
            <button className="chip" onClick={() => act("open_folder", { id }, () => "")}>Папка игры</button>
          </div>
        </div>
      </header>
      {msg && <p role="status">{msg}</p>}
      {info?.text && <section className="panel"><h2>Об игре</h2><p>{info.text.replace(/<[^>]*>/g, "").replace(/&quot;/g, "\"").replace(/&amp;/g, "&")}</p></section>}
      {info && info.shots.length > 0 && <div className="shots">{info.shots.map((s) => <button key={s} aria-label="Скриншот" onClick={() => setBig(s)}><img src={s} alt="" /></button>)}</div>}
      {big && <button className="viewer" aria-label="Закрыть" onClick={() => setBig(null)}><img src={big} alt="" /></button>}
      <section className="panel">
        <h2>Сохранения</h2>
        <div className="bar">
          <button className="act" onClick={exportSaves}>Экспорт</button>
          <button className="act" disabled={running} onClick={importSaves}>Импорт</button>
          <button className="chip" onClick={() => { setMsg("Ищу сохранения…"); invoke<string[]>("save_places", { id }).then((p) => { setPlaces(p); setMsg(""); }).catch((e) => setMsg(String(e))); }}>Где они лежат</button>
          <button className="chip" onClick={pickDir}>Указать папку</button>
          <button className="chip" onClick={() => { invoke("set_save_dir", { id, path: "" }); setPlaces(null); }}>Искать автоматически</button>
        </div>
        {copies.length > 0 && <p>Копии (нажмите дважды, чтобы восстановить):</p>}
        <div className="bar">{copies.slice(0, 5).map((t) => running ? null : <ConfirmButton key={t} className="chip" label={new Date(t * 1000).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} onConfirm={() => act("save_restore", { id, time: t }, (n) => `Восстановлено файлов: ${n}`)} />)}</div>
        {places && (places.length ? places.map((p) => <p key={p}>{p}</p>) : <p>Не найдены. Укажите папку вручную.</p>)}
      </section>
      <Profile id={id} />
      <History id={id} running={running} />
      <section className="panel">
        <h2>Настройки</h2>
        <label>Название<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        {args && <label>Параметры запуска (очистите поле, чтобы убрать)<input value={params} onChange={(e) => setParams(e.target.value)} /></label>}
        <label className="check"><input type="checkbox" checked={admin} onChange={(e) => update({ admin: e.target.checked })} />Запускать от администратора</label>
        <div className="bar">
          <button className="act" onClick={() => update({ name: title.trim() || name, args: params })}>Сохранить</button>
          <button className="chip" onClick={async () => { const c = await open({ filters: [{ name: "Картинки", extensions: ["jpg", "jpeg", "png"] }] }); if (c) update({ cover: c }); }}>Своя обложка</button>
          <button className="chip" onClick={() => { setMsg("Ищу обложки…"); invoke<[string, string][]>("cover_search", { name: title }).then((f) => { setFound(f); setMsg(f.length ? "" : "Не нашлось. Упростите название выше или выберите свой файл"); }); }}>Подобрать обложку</button>
          <ConfirmButton className="chip" label="Убрать из библиотеки" onConfirm={async () => { await invoke("remove", { id }); changed(); back(); }} />
        </div>
        {found && found.length > 0 && <div className="shots covers">{found.map(([n, url]) => <button key={url} title={n} onClick={() => { setFound(null); act("cover_pick", { id, url }, () => "Обложка сохранена"); }}><img src={url} alt={n} onError={(e) => (e.currentTarget.parentElement!.hidden = true)} /></button>)}</div>}
      </section>
      <section className="panel">
        <button className="act" onClick={() => { localStorage.setItem("optGame", String(id)); go("optimize"); }}>Требования, советы и ИИ в «Оптимизации»</button>
        <label>Мои настройки<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => invoke("set_note", { id, note })} /></label>
      </section>
    </>
  );
}
