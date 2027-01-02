// заставка, первый запуск и «Что нового»
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { log } from "./News";
import { clicks, setSound, soundOn } from "./sound";

type Props = { zoom: string; setZoom: (v: string) => void; calm: boolean; setCalm: (v: boolean) => void; go: (page: "remote" | "home") => void };
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* покажем ещё раз */ } };
const current = log[0][0];

export function Welcome({ zoom, setZoom, calm, setCalm, go }: Props) {
  const [splash, setSplash] = useState(!calm);
  const [step, setStep] = useState(0); // 0: мастер закрыт
  const [news, setNews] = useState<typeof log>([]);
  const [games, setGames] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);
  const [sound, setSoundState] = useState(soundOn);
  const count = () => invoke<unknown[]>("list").then((g) => { setGames(g.length); return g.length; });
  const search = async () => {
    setSearching(true);
    try { await invoke("scan"); } catch { /* покажем то, что уже есть */ }
    await count().catch(() => setGames(0));
    setSearching(false);
  };

  useEffect(() => clicks(), []);
  useEffect(() => { const t = setTimeout(() => setSplash(false), 1400); return () => clearTimeout(t); }, []);
  useEffect(() => {
    // у тех, кто уже пользуется лаунчером, игры есть: им только список изменений
    const updates = () => {
      const before = read("version");
      if (before === current) return;
      const known = log.findIndex(([v]) => v === before);
      setNews(log.slice(0, known > 0 ? Math.min(known, 5) : 1));
    };
    if (read("welcomed")) updates();
    else count().then((n) => { if (n) { write("welcomed", "1"); updates(); } else { setStep(1); search(); } }).catch(() => {});
    const again = () => { setStep(1); search(); };
    addEventListener("welcome", again);
    return () => removeEventListener("welcome", again);
  }, []);

  const finish = (page: "remote" | "home") => { write("welcomed", "1"); write("version", current); setStep(0); go(page); };
  const close = () => { write("version", current); setNews([]); };

  if (splash) return <div className="splash" onClick={() => setSplash(false)}><img src="/emblem.png" alt="" /><span>KoHan<b>Play</b></span></div>;
  if (step) return (
    <div className="modal">
      <section className="panel" role="dialog" aria-label="Первый запуск">
        <div className="steps">{[1, 2, 3].map((n) => <i key={n} className={n <= step ? "done" : ""} />)}</div>
        {step === 1 && <>
          <h2>Ваши игры</h2>
          <p className="big">{searching || games === null ? "Ищу игры на компьютере…" : games ? `В библиотеке игр: ${games}` : "Игры не нашлись. Их можно добавить вручную в «Библиотеке»"}</p>
          <div className="bar">
            <button className="primary" disabled={searching} onClick={() => setStep(2)}>Дальше</button>
            <button className="chip" disabled={searching} onClick={search}>Искать ещё раз</button>
          </div>
        </>}
        {step === 2 && <>
          <h2>Внешний вид</h2>
          <label>Размер интерфейса<select value={zoom} onChange={(e) => setZoom(e.target.value)}><option value="auto">Авто, под размер окна</option><option value="0.85">85%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select></label>
          <label className="check"><input type="checkbox" checked={!calm} onChange={(e) => setCalm(!e.target.checked)} />Свечение и анимации</label>
          <label className="check"><input type="checkbox" checked={sound} onChange={(e) => { setSound(e.target.checked); setSoundState(e.target.checked); }} />Звуки интерфейса</label>
          <div className="bar"><button className="primary" onClick={() => setStep(3)}>Дальше</button><button className="chip" onClick={() => setStep(1)}>Назад</button></div>
        </>}
        {step === 3 && <>
          <h2>Телефон и телевизор</h2>
          <p>С телефона можно запускать игры, управлять звуком и смотреть температуры. Подключить можно сейчас или потом.</p>
          <div className="bar"><button className="primary" onClick={() => finish("remote")}>Подключить телефон</button><button className="act" onClick={() => finish("home")}>Позже</button></div>
        </>}
      </section>
    </div>
  );
  if (news.length) return (
    <div className="modal" onClick={close}>
      <section className="panel" role="dialog" aria-label="Что нового" onClick={(e) => e.stopPropagation()}>
        <h2>Что нового</h2>
        {news.map(([v, items]) => <div key={v}><b>Версия {v}</b><ul>{items.map((i) => <li key={i}>{i}</li>)}</ul></div>)}
        <button className="primary" onClick={close}>Понятно</button>
      </section>
    </div>
  );
  return null;
}
