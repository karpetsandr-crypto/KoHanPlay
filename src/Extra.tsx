import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { load, store, names, Config } from "./settings";

export function Extra({ tab }: { tab: string }) {
  const [cfg, setCfg] = useState(load);
  const [auto, setAuto] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { isEnabled().then(setAuto).catch(() => {}); }, []);
  const act = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg(ok); } catch (e) { setMsg(String(e)); } };
  const set = (part: Partial<Config>) => {
    const c = { ...cfg, ...part };
    setCfg(c);
    store(c);
    if (part.key !== undefined || part.corner !== undefined) act(() => invoke("overlay_config", { key: c.key, corner: c.corner }), "Сохранено");
  };
  const report = () => act(async () => {
    const gpu = await invoke("gpu_name");
    await navigator.clipboard.writeText(`KoHanPlay 0.21.0\nВидеокарта: ${gpu ?? "не определена"}\nСистема: ${navigator.userAgent}\nЧто случилось: `);
  }, "Скопировано. Вставьте в сообщение и допишите, что случилось.");
  return (
    <>
      {msg && <p role="status">{msg}</p>}
      {tab === "overlay" && <>
      <div className="bar">
        <button className="act" onClick={() => set({ temps: true, key: "F9", corner: 2 })}>Только температуры по F9 внизу</button>
        <button className="act" onClick={() => act(() => invoke("cpu_temp_install"), "Согласитесь на установку. Температура процессора появится через несколько секунд")}>Включить температуру процессора</button>
      </div>
      <label className="check"><input type="checkbox" checked={cfg.temps} onChange={(e) => set({ temps: e.target.checked })} />В оверлее только температуры</label>
      <label className="check"><input type="checkbox" checked={cfg.row} onChange={(e) => set({ row: e.target.checked })} />Горизонтальная полоска</label>
      <label>Клавиша оверлея<select value={cfg.key} onChange={(e) => set({ key: e.target.value })}>{["Ctrl+Shift+O", "F8", "F9", "F10", "Alt+Z"].map((k) => <option key={k}>{k}</option>)}</select></label>
      <label>Угол экрана<select value={cfg.corner} onChange={(e) => set({ corner: +e.target.value })}>{["Слева сверху", "Справа сверху", "Слева снизу", "Справа снизу"].map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>
      <label>Непрозрачность: {cfg.opacity}%<input type="range" min={30} max={100} value={cfg.opacity} onChange={(e) => set({ opacity: +e.target.value })} /></label>
      <div className="bar">{names.map((n, i) => <label className="check" key={n}><input type="checkbox" checked={cfg.show.includes(i)} onChange={(e) => set({ show: e.target.checked ? [...cfg.show, i] : cfg.show.filter((x) => x !== i) })} />{n}</label>)}</div>
      <label>Предупреждать при температуре GPU, °C<input type="number" value={cfg.temp} onChange={(e) => set({ temp: +e.target.value || 85 })} /></label>
      <label>Предупреждать при заполнении памяти, %<input type="number" value={cfg.memory} onChange={(e) => set({ memory: +e.target.value || 95 })} /></label>
      <button className="act" onClick={() => act(() => invoke("allow_fps"), "Если Windows подтвердила запрос, выйдите из учётной записи и войдите снова.")}>Разрешить FPS</button>
      </>}
      {tab === "general" && <>
      <label className="check"><input type="checkbox" checked={auto} onChange={(e) => { const v = e.target.checked; act(async () => { await (v ? enable() : disable()); setAuto(v); }, "Сохранено"); }} />Запускать вместе с Windows</label>
      <button className="act" onClick={report}>Сообщить о проблеме</button>
      </>}
      {tab === "library" && <div className="bar">
        <button className="act" onClick={async () => { const path = await save({ defaultPath: "kohanplay-library.json" }); if (path) act(() => invoke("export", { path }), "Копия сохранена"); }}>Сохранить копию библиотеки</button>
        <button className="act" onClick={async () => { const path = await open({ filters: [{ name: "Копия", extensions: ["json"] }] }); if (path) act(() => invoke("import", { path }), "Библиотека восстановлена"); }}>Восстановить</button>
      </div>}
    </>
  );
}
