import { useEffect, useState } from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { load as config, names, units, warnings } from "./settings";

type Stats = (number | null)[];
const rows = names.map((n, i) => [n, units[i]]);

function useHistory() {
  const [history, setHistory] = useState<Stats[]>([]);
  useEffect(() => {
    const load = () => invoke<Stats>("stats").then((v) => setHistory((h) => [...h.slice(-119), v])).catch(() => {});
    load();
    const i = setInterval(load, 1000);
    return () => clearInterval(i);
  }, []);
  return history;
}

export function useGpu() {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => { invoke<string | null>("gpu_name").then(setName).catch(() => {}); }, []);
  return name;
}

export function Overlay() {
  useEffect(() => {
    const w = getCurrentWindow();
    const fit = async () => {
      const c = config();
      const hud = document.querySelector<HTMLElement>(".hud");
      if (!hud) return;
      await w.setSize(new LogicalSize(Math.ceil(hud.offsetWidth) + 8, Math.ceil(hud.offsetHeight) + 8)).catch(() => {});
      document.body.dataset.corner = String(c.corner);
      // размер применяется не мгновенно
      setTimeout(() => invoke("overlay_place", { corner: c.corner }).catch(() => {}), 150);
    };
    fit();
    const i = setInterval(fit, 3000);
    return () => clearInterval(i);
  }, []);
  const now = useHistory().at(-1) ?? [];
  const cfg = config();
  return (
    <div className={cfg.row ? "hud row" : "hud"} style={{ opacity: cfg.opacity / 100 }}>
      {cfg.temps && <div className="big"><span>CPU <b>{now[7] ?? "—"}°</b></span><span>GPU <b>{now[4] ?? "—"}°</b></span></div>}
      {!cfg.temps && rows.map(([n, u], i) => cfg.show.includes(i) && now[i] != null && <div key={n}><span>{n}</span><b>{now[i]}{u}</b></div>)}
      {warnings(now, cfg).map((w) => <p key={w}>{w}</p>)}
    </div>
  );
}

const gb = (b: number) => `${(b / 1073741824).toFixed(1)} ГБ`;

function Storage() {
  const [disks, setDisks] = useState<[string, number, number][]>([]);
  const [sizes, setSizes] = useState<[string, number][] | null>(null);
  const [reports, setReports] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { invoke<typeof disks>("disks").then(setDisks).catch(() => {}); invoke<typeof reports>("reports").then(setReports).catch(() => {}); }, []);
  return (
    <>
      {reports.length > 0 && <section className="panel"><h2>Последние сеансы</h2>{reports.map(([n, r]) => <p key={n}><b>{n}</b>: {r}</p>)}</section>}
      <section className="panel">
        <h2>Диски</h2>
        {disks.map(([n, free, total]) => <div key={n} className="bar head"><span>{n}</span><span>свободно {gb(free)} из {gb(total)}</span></div>)}
        <button className="act" disabled={busy} onClick={() => { setBusy(true); invoke<[string, number][]>("sizes").then(setSizes).finally(() => setBusy(false)); }}>{busy ? "Считаю…" : "Посчитать размер игр"}</button>
        {sizes?.map(([n, s]) => <div key={n} className="bar head"><span>{n}</span><span>{gb(s)}</span></div>)}
      </section>
    </>
  );
}

export function Monitor() {
  const history = useHistory();
  const gpu = useGpu();
  const [peak, setPeak] = useState([0, 0]);
  useEffect(() => { invoke<number[]>("peaks").then(setPeak).catch(() => {}); }, [history]);
  const [games, setGames] = useState<[number, string, string, string, boolean, number][]>([]);
  useEffect(() => { invoke<typeof games>("list").then(setGames).catch(() => {}); }, []);
  const top = games.filter((g) => g[5] >= 60).sort((a, b) => b[5] - a[5]).slice(0, 5);
  return (
    <>
      {gpu && <h2>{gpu}</h2>}
      <p>Максимум с запуска: процессор {peak[0] || "—"} °C, видеокарта {peak[1] || "—"} °C</p>
      <div className={`charts n${rows.filter((_, i) => history.at(-1)?.[i] != null).length}`}>
        {rows.map(([n, u], i) => {
          if (history.at(-1)?.[i] == null) return null;
          const max = [5, 6, 8, 9].includes(i) ? Math.max(100, ...history.map((h) => h[i] ?? 0)) : 100;
          const now = history.at(-1)?.[i];
          return (
            <section className="panel" key={n}>
              <div className="bar head"><h2>{n}</h2><strong>{now != null ? `${now}${u}` : "нет данных"}</strong></div>
              <svg viewBox={`0 0 ${Math.max(history.length - 1, 1)} 30`} preserveAspectRatio="none">
                <polyline points={history.flatMap((h, x) => (h[i] == null ? [] : [`${x},${30 - (h[i]! / max) * 29}`])).join(" ")} />
              </svg>
            </section>
          );
        })}
      </div>
      <Storage />
      <section className="panel">
        <h2>Время в играх</h2>
        {top.length === 0 && <p>Статистика появится после первой игры.</p>}
        {top.map((g) => (
          <div key={g[0]}>
            <div className="bar head"><span>{g[1]}</span><span>{(g[5] / 3600).toFixed(1)} ч</span></div>
            <div className="meter" style={{ width: `${(g[5] / top[0][5]) * 100}%` }} />
          </div>
        ))}
      </section>
    </>
  );
}
