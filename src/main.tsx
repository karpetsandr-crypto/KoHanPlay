import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check, Update } from "@tauri-apps/plugin-updater";
import { Home, Gamepad2, Settings, Cpu, Bot, Activity, Wifi, Network, Puzzle, BarChart3, Minus, Square, X, Tv } from "lucide-react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { Monitor, Overlay } from "./Monitor";
import { Extra } from "./Extra";
import { load, warnings } from "./settings";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { Optimize } from "./Optimize";
import { Remote } from "./Remote";
import { Pc } from "./Pc";
import { Deck } from "./Deck";
import { Home as HomePage } from "./Home";
import { Bells, useGamepad } from "./Shell";
import { Lan } from "./Lan";
import { Welcome } from "./Welcome";
import { Couch, toggleCouch } from "./Couch";
import { useLan } from "./lanStore";
import { Library } from "./Library";

const menu = [["home", Home, "Главная"], ["library", Gamepad2, "Библиотека"], ["optimize", Cpu, "Оптимизация"], ["remote", Wifi, "Телефон и ТВ"], ["lan", Network, "Локальная сеть"], ["monitor", Activity, "Мониторинг"], ["settings", Settings, "Настройки"]] as const;
type Page = (typeof menu)[number][0];

const stored = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };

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
  useGamepad();
  const lan = useLan();
  const news = lan.unread > 0 || lan.transfers.some((t) => t.waiting);
  const { mode, zoom, change } = useZoom();
  const [update, setUpdate] = useState<Update | null>(null);
  const [status, setStatus] = useState("Готово к работе");
  useEffect(() => { check().then(setUpdate).catch(() => setStatus("Не удалось проверить обновления")); }, []);
  const install = async () => {
    setStatus("Скачиваю обновление…");
    try { await invoke("before_update"); await update!.downloadAndInstall(); } catch (e) { setStatus(`Обновление не установилось: ${e}`); }
  };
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
        if (w.length && load().notify && Date.now() - last > 300000) {
          last = Date.now();
          if ((await isPermissionGranted()) || (await requestPermission()) === "granted") sendNotification({ title: "KoHanPlay", body: w.join(". ") });
        }
      } catch { /* следующий замер */ }
    }, 3000);
    return () => clearInterval(i);
  }, []);
  const [page, setPage] = useState<Page>("home");
  const [calm, setCalm] = useState(() => stored("calm"));
  const toggle = (k: string, v: boolean, set: (v: boolean) => void) => {
    set(v);
    try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* настройка действует до перезапуска */ }
  };
  return (
    <div data-page={page} className={`app${calm ? " calm" : ""}`} style={{ zoom, width: `calc(100vw / ${zoom})`, height: `calc(100vh / ${zoom})` }}>
      <Welcome zoom={mode} setZoom={change} calm={calm} setCalm={(v) => toggle("calm", v, setCalm)} go={setPage} />
      <Couch />
      <nav>
        <div className="brand"><img src="/emblem.png" alt="" /><span>KoHan<b>Play</b></span></div>
        {menu.map(([id, Icon, label]) => (
          <button key={id} aria-current={id === page ? "page" : undefined} onClick={() => setPage(id)}><Icon size={20} />{label}{id === "lan" && news && <i className="badge" />}</button>
        ))}
        <div className="promo"><strong>KoHanPlay</strong>Твой игровой помощник на каждый день</div>
      </nav>
      <div className="top" data-tauri-drag-region>
        <button aria-label="Режим «с дивана»" title="Режим «с дивана» (F11)" onClick={toggleCouch}><Tv size={17} /></button>
        <Bells />
        <button aria-label="Свернуть" onClick={() => win.minimize()}><Minus size={16} /></button>
        <button aria-label="Развернуть" onClick={() => win.toggleMaximize()}><Square size={14} /></button>
        <button aria-label="Закрыть" onClick={() => win.close()}><X size={18} /></button>
      </div>
      <main>
        {page === "settings" ? (
          <Extra calm={calm} setCalm={(v) => toggle("calm", v, setCalm)} zoom={mode} setZoom={change} checkNow={checkNow} status={status} />
        ) : page === "optimize" ? (
          <Optimize />
        ) : page === "lan" ? (
          <Lan />
        ) : page === "remote" ? (
          <Remote />
        ) : page === "monitor" ? (
          <Monitor />
        ) : (
          page === "home" ? <HomePage openGame={(id) => { localStorage.setItem("openCard", String(id)); setPage("library"); }} toLibrary={() => setPage("library")} /> : <Library key={page} go={setPage} />
        )}
      </main>
      <aside hidden={page === "monitor"}>
        <Pc />
        <Deck />
      </aside>
      <footer>
        <span><i className="ok" />{status}</span><span>Версия: 0.42.0</span><Count />
        {update && <button className="primary" onClick={install}>Обновить до {update.version}</button>}
      </footer>
    </div>
  );
}
const overlay = location.search.includes("overlay");
if (overlay) document.documentElement.classList.add("ov");
createRoot(document.getElementById("root")!).render(overlay ? <Overlay /> : <App />);
