import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { advise, Specs } from "./Optimize";
import { AiMode } from "./Ai";
import { Requirements } from "./Requirements";
import { ConfirmButton } from "./Confirm";
import { History, Profile } from "./Profile";
import { Notice } from "./Notice";

// яркий цвет обложки для кнопок и рамок карточки
function accent(src: string) {
  return new Promise<string>((done) => {
    const img = new Image();
    img.onerror = () => done("");
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24; canvas.height = 36;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0, 24, 36);
        const d = ctx.getImageData(0, 0, 24, 36).data;
        let r = 0, g = 0, b = 0, total = 0;
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
          // насыщенные и светлые точки важнее серых и чёрных
          const weight = ((max - min) / 255) ** 2 * (max / 255);
          r += d[i] * weight; g += d[i + 1] * weight; b += d[i + 2] * weight; total += weight;
        }
        if (total < 1) return done("");
        const top = Math.max(r, g, b) / total;
        const k = 210 / Math.max(top, 1) / total;
        done(`rgb(${Math.round(r * k)} ${Math.round(g * k)} ${Math.round(b * k)})`);
      } catch { done(""); }
    };
    img.src = src;
  });
}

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
  const [art, setArt] = useState<{ src: string; color: string } | null>(null);
  useEffect(() => { invoke<string | null>("cover", { id }).then(async (src) => setArt(src ? { src, color: await accent(src) } : null)).catch(() => setArt(null)); }, [id, msg]);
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
  const wide = info?.back || info?.shots[0];
  return (
    <div className="game" style={art?.color ? ({ "--accent": art.color } as React.CSSProperties) : undefined}>
      <button className="chip" onClick={back}>← Назад</button>
      <header className="gamehead">
        {(wide || art) && <img key={wide || "cover"} className={wide ? "backdrop" : "backdrop soft"} src={wide || art!.src} alt="" onError={(e) => (e.currentTarget.hidden = true)} />}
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
      <Notice text={msg} fixes={[{ when: /os error 740/, label: "Запускать от администратора", run: async () => { await update({ admin: true }); act("play", { id }, () => ""); } }, { when: /os error (2|3)\b/, label: "Открыть папку игры", run: () => act("open_folder", { id }, () => "") }]} />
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
    </div>
  );
}
