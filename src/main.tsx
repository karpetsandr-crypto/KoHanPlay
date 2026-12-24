import { useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { Library } from "./Library";

const menu = [["home", "⌂", "Главная"], ["library", "▦", "Библиотека"], ["settings", "⚙", "Настройки"]] as const;
const soon = ["Оптимизация", "Gaming AI", "Мониторинг", "Remote Gaming", "Моды", "Статистика"];
type Page = (typeof menu)[number][0];

const stored = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };

function App() {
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
        {menu.map(([id, icon, label]) => (
          <button key={id} aria-current={id === page ? "page" : undefined} onClick={() => setPage(id)}><i>{icon}</i>{label}</button>
        ))}
        <p className="soon">Скоро</p>
        {soon.map((s) => <button key={s} disabled>{s}</button>)}
      </nav>
      <main>
        {page === "settings" ? (
          <section className="panel">
            <h2>Настройки</h2>
            <label className="check"><input type="checkbox" checked={calm} onChange={(e) => toggle("calm", e.target.checked, setCalm)} />Отключить свечение и анимации</label>
            <label className="check"><input type="checkbox" checked={compact} onChange={(e) => toggle("compact", e.target.checked, setCompact)} />Компактный режим</label>
            <p>Версия 0.2.0</p>
          </section>
        ) : (
          <Library key={page} home={page === "home"} all={() => setPage("library")} />
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
