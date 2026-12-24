import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check, Update } from "@tauri-apps/plugin-updater";
import { Home, Gamepad2, Settings, Cpu, Bot, Activity, Wifi, Puzzle, BarChart3, Minus, Square, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { Library } from "./Library";

const menu = [["home", Home, "Главная"], ["library", Gamepad2, "Библиотека"], ["settings", Settings, "Настройки"]] as const;
const soon = [[Cpu, "Оптимизация"], [Bot, "Gaming AI"], [Activity, "Мониторинг"], [Wifi, "Remote Gaming"], [Puzzle, "Моды"], [BarChart3, "Статистика"]] as const;
type Page = (typeof menu)[number][0];

const stored = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };

function Pc() {
  const [v, setV] = useState<(number | null)[]>([]);
  useEffect(() => { const load = () => invoke<(number | null)[]>("stats").then(setV).catch(() => {}); load(); const i = setInterval(load, 2000); return () => clearInterval(i); }, []);
  return (
    <section className="panel"><h2>Ваш ПК</h2>
      <div className="rings">{["CPU", "RAM", "GPU", "VRAM"].map((n, i) => (
        <div key={n} className={`ring r${i}`} style={{ "--v": v[i] ?? 0 } as React.CSSProperties}><span>{n}<strong>{v[i] ?? "—"}{v[i] != null && "%"}</strong></span></div>
      ))}</div>
      <p>Температура GPU: <strong>{v[4] ?? "—"} °C</strong><br />Мощность GPU: <strong>{v[5] ?? "—"} Вт</strong></p>
    </section>
  );
}

function App() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [status, setStatus] = useState("Готово к работе");
  useEffect(() => { check().then(setUpdate).catch(() => setStatus("Не удалось проверить обновления")); }, []);
  const install = async () => {
    setStatus("Скачиваю обновление…");
    try { await update!.downloadAndInstall(); } catch (e) { setStatus(`Обновление не установилось: ${e}`); }
  };
  const win = getCurrentWindow();
  const [page, setPage] = useState<Page>("home");
  const [calm, setCalm] = useState(() => stored("calm"));
  const [compact, setCompact] = useState(() => stored("compact"));
  const toggle = (k: string, v: boolean, set: (v: boolean) => void) => {
    set(v);
    try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* настройка действует до перезапуска */ }
  };
  return (
    <div className={`app${calm ? " calm" : ""}${compact ? " compact" : ""}`}>
      <nav>
        <div className="brand"><img src="/emblem.png" alt="" /><span>KoHan<b>Play</b></span></div>
        {menu.map(([id, Icon, label]) => (
          <button key={id} aria-current={id === page ? "page" : undefined} onClick={() => setPage(id)}><Icon size={20} />{label}</button>
        ))}
        <p className="soon">Скоро</p>
        {soon.map(([Icon, s]) => <button key={s} disabled><Icon size={16} />{s}</button>)}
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
            <label className="check"><input type="checkbox" checked={calm} onChange={(e) => toggle("calm", e.target.checked, setCalm)} />Отключить свечение и анимации</label>
            <label className="check"><input type="checkbox" checked={compact} onChange={(e) => toggle("compact", e.target.checked, setCompact)} />Компактный режим</label>
            <p>Версия 0.3.0</p>
          </section>
        ) : (
          <Library key={page} home={page === "home"} all={() => setPage("library")} />
        )}
      </main>
      <aside>
        <Pc />
        <section className="panel ai"><h2>Gaming AI</h2><img src="/bot.jpg" alt="" /><p>Советы по настройкам и прохождению появятся в следующей версии.</p></section>
      </aside>
      <footer>
        <span>{status}</span><span>Версия 0.3.0</span>
        {update && <button className="primary" onClick={install}>Обновить до {update.version}</button>}
      </footer>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
