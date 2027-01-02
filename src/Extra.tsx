import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { open, save } from "@tauri-apps/plugin-dialog";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { blocks, shown } from "./Home";
import { load, store, names, Config } from "./settings";
import { setSound, soundOn } from "./sound";
import { Notice } from "./Notice";

type Props = { calm: boolean; setCalm: (v: boolean) => void; zoom: string; setZoom: (v: string) => void; checkNow: () => void; status: string };
const corners = ["Слева сверху", "Справа сверху", "Слева снизу", "Справа снизу"];

export function Extra({ calm, setCalm, zoom, setZoom, checkNow, status }: Props) {
  const [cfg, setCfg] = useState(load);
  const [auto, setAuto] = useState(false);
  const [sound, setSoundState] = useState(soundOn);
  const [couch, setCouch] = useState(() => localStorage.getItem("couchStart") === "1");
  const [msg, setMsg] = useState("");
  const [home, setHome] = useState(() => Object.fromEntries(blocks.map(([k]) => [k, shown(k)])));
  useEffect(() => { isEnabled().then(setAuto).catch(() => {}); }, []);
  const act = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg(ok); } catch (e) { setMsg(String(e)); } };
  const set = (part: Partial<Config>) => {
    const c = { ...cfg, ...part };
    setCfg(c);
    store(c);
    if (part.key !== undefined || part.corner !== undefined) act(() => invoke("overlay_config", { key: c.key, corner: c.corner }), "Сохранено");
  };
  const report = () => act(async () => {
    const [version, gpu] = await Promise.all([getVersion(), invoke("gpu_name")]);
    await navigator.clipboard.writeText(`KoHanPlay ${version}\nВидеокарта: ${gpu ?? "не определена"}\nСистема: ${navigator.userAgent}\nЧто случилось: `);
  }, "Скопировано. Вставьте в сообщение и допишите, что случилось.");
  const check = (text: string, checked: boolean, change: (v: boolean) => void) => (
    <label className="check" key={text}><input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />{text}</label>
  );
  return (
    <>
      <Notice text={msg} />
      <section className="panel">
        <h2>Общие</h2>
        {check("Запускать вместе с Windows", auto, (v) => act(async () => { await (v ? enable() : disable()); setAuto(v); }, "Сохранено"))}
        {check("Отключить свечение и анимации", calm, setCalm)}
        {check("Открывать режим «с дивана» при запуске", couch, (v) => { localStorage.setItem("couchStart", v ? "1" : "0"); setCouch(v); })}
        {check("Звуки интерфейса", sound, (v) => { setSound(v); setSoundState(v); })}
        <label>Размер интерфейса<select value={zoom} onChange={(e) => setZoom(e.target.value)}><option value="auto">Авто, под размер окна</option><option value="0.85">85%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select></label>
        <div className="bar"><button className="act" onClick={checkNow}>Проверить обновления</button><button className="chip" onClick={() => dispatchEvent(new Event("welcome"))}>Пройти первый запуск</button><span role="status">{status}</span></div>
      </section>
      <section className="panel">
        <h2>Главная страница</h2>
        {blocks.map(([k, n]) => check(n, home[k], (v) => { localStorage.setItem(`home-${k}`, v ? "1" : "0"); setHome({ ...home, [k]: v }); }))}
      </section>
      <section className="panel">
        <div className="bar head"><h2>Оверлей в игре</h2><button className="primary" onClick={() => invoke("toggle_overlay").catch((e) => setMsg(String(e)))}>Показать или скрыть</button></div>
        <p>В игре включается клавишей. Игра должна быть в режиме «Окно без рамки».</p>
        <label>Клавиша<select value={cfg.key} onChange={(e) => set({ key: e.target.value })}>{["Ctrl+Shift+O", "F8", "F9", "F10", "Alt+Z"].map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Угол экрана<select value={cfg.corner} onChange={(e) => set({ corner: +e.target.value })}>{corners.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>
        <label>Вид<select value={cfg.row ? 1 : 0} onChange={(e) => set({ row: e.target.value === "1" })}><option value={0}>Столбик</option><option value={1}>Полоска</option></select></label>
        <label>Непрозрачность: {cfg.opacity}%<input type="range" min={30} max={100} value={cfg.opacity} onChange={(e) => set({ opacity: +e.target.value })} /></label>
        <span>Что показывать</span>
        <div className="bar">{names.map((n, i) => i !== 7 && <button key={n} className="chip" aria-pressed={cfg.show.includes(i)} onClick={() => set({ show: cfg.show.includes(i) ? cfg.show.filter((x) => x !== i) : [...cfg.show, i] })}>{n}</button>)}</div>
        <details>
          <summary>FPS не показывается?</summary>
          <p>Windows даёт считать кадры только участникам особой группы. Разрешите один раз, затем выйдите из учётной записи Windows и войдите снова.</p>
          <button className="act" onClick={() => act(() => invoke("allow_fps"), "Если Windows подтвердила запрос, выйдите из учётной записи и войдите снова.")}>Разрешить FPS</button>
        </details>
      </section>
      <section className="panel">
        <h2>Уведомления</h2>
        {check("Предупреждать о перегреве и нехватке памяти", cfg.notify, (v) => set({ notify: v }))}
        <label>Температура видеокарты, °C<input type="number" value={cfg.temp} onChange={(e) => set({ temp: +e.target.value || 85 })} /></label>
        <label>Заполнение памяти, %<input type="number" value={cfg.memory} onChange={(e) => set({ memory: +e.target.value || 95 })} /></label>
      </section>
      <section className="panel">
        <h2>Данные</h2>
        <div className="bar">
          <button className="act" onClick={async () => { const path = await save({ defaultPath: "kohanplay-library.json" }); if (path) act(() => invoke("export", { path }), "Копия сохранена"); }}>Сохранить копию библиотеки</button>
          <button className="act" onClick={async () => { const path = await open({ filters: [{ name: "Копия", extensions: ["json"] }] }); if (path) act(() => invoke("import", { path }), "Библиотека восстановлена"); }}>Восстановить из копии</button>
          <button className="act" onClick={report}>Сообщить о проблеме</button>
        </div>
      </section>
    </>
  );
}
