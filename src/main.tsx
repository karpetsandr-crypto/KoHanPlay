import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check, Update } from "@tauri-apps/plugin-updater";
import { Home, Gamepad2, Settings, Cpu, Bot, Activity, Wifi, Network, Puzzle, BarChart3, Minus, Square, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { Monitor, Overlay, useGpu } from "./Monitor";
import { Extra } from "./Extra";
import { load, warnings } from "./settings";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { Optimize } from "./Optimize";
import { Remote } from "./Remote";
import { News } from "./News";
import { Lan } from "./Lan";
import { Library } from "./Library";

const menu = [["home", Home, "Главная"], ["library", Gamepad2, "Библиотека"], ["optimize", Cpu, "Оптимизация"], ["remote", Wifi, "Remote"], ["lan", Network, "Локальная сеть"], ["monitor", Activity, "Мониторинг"], ["settings", Settings, "Настройки"]] as const;
type Page = (typeof menu)[number][0];

const stored = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };

function LastSession() {
  const [r, setR] = useState<[string, string] | null>(null);
  useEffect(() => { const load = () => invoke<[string, string][]>("reports").then((v) => setR(v[0] ?? null)).catch(() => {}); load(); const i = setInterval(load, 10000); return () => clearInterval(i); }, []);
  return <section className="panel"><h2>Последний сеанс</h2>{r ? <p><strong>{r[0]}</strong><br />{r[1]}</p> : <p>Появится после первой игры.</p>}</section>;
}

function Pc() {
  const [v, setV] = useState<(number | null)[]>([]);
  const gpu = useGpu();
  const [load, setLoad] = useState<number[]>([]);
  useEffect(() => { if (v.length) setLoad((h) => [...h.slice(-39), v[2] ?? v[0] ?? 0]); }, [v]);
  useEffect(() => { const load = () => invoke<(number | null)[]>("stats").then(setV).catch(() => {}); load(); const i = setInterval(load, 2000); return () => clearInterval(i); }, []);
  return (
    <section className="panel"><h2>Ваш ПК</h2>
      <div className="rings">{["CPU", "RAM", "GPU", "VRAM"].map((n, i) => v[i] != null && (
        <div key={n} className={`ring r${i}`} style={{ "--v": v[i] ?? 0 } as React.CSSProperties}><span>{n}<strong>{v[i] ?? "—"}{v[i] != null && "%"}</strong></span></div>
      ))}</div>
      <svg className="spark" viewBox="0 0 39 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={load.map((y, x) => `${x},${100 - y}`).join(" ")} /></svg>
      {gpu && <p>{gpu}</p>}
      <div className="facts">{v[7] != null && <p>Процессор<strong>{v[7]} °C</strong></p>}{v[4] != null && <p>Температура GPU<strong>{v[4]} °C</strong></p>}{v[5] != null && <p>Энергопотребление<strong>{v[5]} Вт</strong></p>}</div>
    </section>
  );
}

// интерфейс нарисован под 1280×760 и масштабируется под размер окна
function useZoom() {
  const [mode, setMode] = useState(() => { try { return localStorage.getItem("zoom2") ?? "1"; } catch { return "auto"; } });
  const [size, setSize] = useState([innerWidth, innerHeight]);
  useEffect(() => {
    const f = () => setSize([innerWidth, innerHeight]);
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  const zoom = mode === "auto" ? Math.min(1.6, Math.max(0.75, Math.min(size[0] / 1280, size[1] / 760))) : +mode;
  const change = (m: string) => { setMode(m); localStorage.setItem("zoom2", m); };
  return { mode, zoom, change };
}

function Count() {
  const [n, setN] = useState(0);
  useEffect(() => { const load = () => invoke<unknown[]>("list").then((g) => setN(g.length)).catch(() => {}); load(); const i = setInterval(load, 10000); return () => clearInterval(i); }, []);
  return <><span>Игр в библиотеке: {n}</span><span className="slogan">KoHanPlay: больше, чем лаунчер!</span></>;
}

function App() {
  const { mode, zoom, change } = useZoom();
  const [update, setUpdate] = useState<Update | null>(null);
  const [status, setStatus] = useState("Готово к работе");
  useEffect(() => { check().then(setUpdate).catch(() => setStatus("Не удалось проверить обновления")); }, []);
  const install = async () => {
    setStatus("Скачиваю обновление…");
    try { await invoke("before_update"); await update!.downloadAndInstall(); } catch (e) { setStatus(`Обновление не установилось: ${e}`); }
  };
  const [tab, setTab] = useState("general");
  const win = getCurrentWindow();
  const checkNow = async () => {
    setStatus("Проверяю обновления…");
    try { const u = await check(); setUpdate(u); setStatus(u ? `Есть версия ${u.version}: нажмите кнопку внизу` : "У вас последняя версия"); }
    catch (e) { setStatus(`Не удалось проверить: ${e}`); }
  };
  useEffect(() => { if (localStorage.getItem("away") === "1") invoke("tunnel_start").catch(() => {}); }, []);
  useEffect(() => {
    const c = load();
    invoke("overlay_config", { key: c.key, corner: c.corner }).catch((e) => setStatus(String(e)));
    let last = 0;
    const i = setInterval(async () => {
      try {
        const w = warnings(await invoke<(number | null)[]>("stats"), load());
        setStatus(w[0] ?? "Готово к работе");
        if (w.length && Date.now() - last > 300000) {
          last = Date.now();
          if ((await isPermissionGranted()) || (await requestPermission()) === "granted") sendNotification({ title: "KoHanPlay", body: w.join(". ") });
        }
      } catch { /* следующий замер */ }
    }, 3000);
    return () => clearInterval(i);
  }, []);
  const [page, setPage] = useState<Page>("home");
  const [calm, setCalm] = useState(() => stored("calm"));
  const [compact, setCompact] = useState(() => stored("compact"));
  const toggle = (k: string, v: boolean, set: (v: boolean) => void) => {
    set(v);
    try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* настройка действует до перезапуска */ }
  };
  return (
    <div data-page={page} className={`app${calm ? " calm" : ""}${compact ? " compact" : ""}`} style={{ zoom, width: `calc(100vw / ${zoom})`, height: `calc(100vh / ${zoom})` }}>
      <nav>
        <div className="brand"><img src="/emblem.png" alt="" /><span>KoHan<b>Play</b></span></div>
        {menu.map(([id, Icon, label]) => (
          <button key={id} aria-current={id === page ? "page" : undefined} onClick={() => setPage(id)}><Icon size={20} />{label}</button>
        ))}
        <div className="promo"><strong>KoHanPlay</strong>Твой игровой помощник на каждый день</div>
      </nav>
      <div className="top" data-tauri-drag-region>
        <button aria-label="Свернуть" onClick={() => win.minimize()}><Minus size={16} /></button>
        <button aria-label="Развернуть" onClick={() => win.toggleMaximize()}><Square size={14} /></button>
        <button aria-label="Закрыть" onClick={() => win.close()}><X size={18} /></button>
      </div>
      <main>
        {page === "settings" ? (
          <section className="panel">
            <h2>Настройки</h2>
            <div className="bar">{[["general", "Общие"], ["overlay", "Оверлей"], ["library", "Библиотека"]].map(([k, n]) => <button key={k} className="chip" aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>)}</div>
            {tab === "general" && <>
            <label className="check"><input type="checkbox" checked={calm} onChange={(e) => toggle("calm", e.target.checked, setCalm)} />Отключить свечение и анимации</label>
            <label className="check"><input type="checkbox" checked={compact} onChange={(e) => toggle("compact", e.target.checked, setCompact)} />Компактный режим</label>
            </>}
            <p>Для оверлея переключите игру в режим «Окно без рамки».</p>
            {tab === "general" && <label>Размер интерфейса<select value={mode} onChange={(e) => change(e.target.value)}><option value="0.85">85%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select></label>}
            {tab === "general" && <><button className="act" onClick={checkNow}>Проверить обновления</button><p role="status">{status}</p></>}
            <Extra tab={tab} />
            <p>Версия 0.15.0</p>
          </section>
        ) : page === "optimize" ? (
          <Optimize />
        ) : page === "lan" ? (
          <Lan />
        ) : page === "remote" ? (
          <Remote />
        ) : page === "monitor" ? (
          <Monitor />
        ) : (
          <Library key={page} home={page === "home"} all={() => setPage("library")} go={setPage} />
        )}
      </main>
      <aside hidden={page === "monitor"}>
        <Pc />
        <LastSession />
        <News />
      </aside>
      <footer>
        <span><i className="ok" />{status}</span><span>Версия: 0.15.0</span><Count />
        {update && <button className="primary" onClick={install}>Обновить до {update.version}</button>}
      </footer>
    </div>
  );
}
const overlay = location.search.includes("overlay");
if (overlay) document.documentElement.classList.add("ov");
createRoot(document.getElementById("root")!).render(overlay ? <Overlay /> : <App />);
