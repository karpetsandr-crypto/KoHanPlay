import { useState } from "react";
import { createRoot } from "react-dom/client";
import { t } from "./ru";
import "./style.css";

const pages = ["library", "pc", "settings"] as const;
type Page = (typeof pages)[number];

function App() {
  const [page, setPage] = useState<Page>("library");
  return (
    <div className="app">
      <nav>
        <div className="brand"><img src="/emblem.png" alt="" />KoHanPlay</div>
        {pages.map((p) => (
          <button key={p} aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>{t[p]}</button>
        ))}
      </nav>
      <main>
        <h1>{t[page]}</h1>
        {page === "library" ? (
          <section className="empty">
            <img src="/emblem.png" alt="" />
            <h2>{t.empty}</h2>
            <p>{t.emptyHint}</p>
          </section>
        ) : (
          <p>{page === "pc" ? t.pcHint : t.settingsHint}</p>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
