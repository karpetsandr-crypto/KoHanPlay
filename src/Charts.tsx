import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Sensor = { id: string; name: string; unit: string; off: boolean; values: (number | null)[] };
type Data = { list: Sensor[]; points: number; top: [string, number, number][]; cores: number[]; off: string[] };
const show = (v: number) => (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toString());

function Chart({ s, points }: { s: Sensor; points: number }) {
  const real = s.values.filter((v): v is number => v != null);
  const now = s.values.at(-1), peak = Math.max(0, ...real);
  // проценты всегда до 100, остальное по самому большому значению
  const max = s.unit === "%" ? 100 : Math.max(peak * 1.15, 1);
  const start = points - s.values.length;
  const line = s.values.flatMap((v, i) => (v == null ? [] : [`${start + i},${100 - (v / max) * 100}`])).join(" ");
  const net = s.id === "down" || s.id === "up";
  return (
    <section className={`panel chart${net ? " wide" : ""}`}>
      <div className="bar head"><h2>{s.name}</h2><strong>{now != null ? `${show(now)} ${s.unit}` : "—"}</strong></div>
      {net && now != null && <small>{show(now * 8)} Мбит/с · пик {show(peak)} МБ/с ({show(peak * 8)} Мбит/с) · всего за период {show(real.reduce((a, v) => a + v, 0))} МБ</small>}
      <div className="plot">
        <span>{show(max)}</span><span>0</span>
        <svg viewBox={`0 0 ${points} 100`} preserveAspectRatio="none">
          {[25, 50, 75].map((y) => <line key={y} x1="0" x2={points} y1={y} y2={y} />)}
          {Array.from({ length: 9 }, (_, i) => <line key={`x${i}`} x1={((i + 1) * points) / 10} x2={((i + 1) * points) / 10} y1="0" y2="100" />)}
          {real.length > 1 && <><polygon points={`${start},100 ${line} ${points},100`} /><polyline points={line} /></>}
        </svg>
      </div>
      {real.length > 0 && <small>мин {show(Math.min(...real))} · среднее {show(real.reduce((a, v) => a + v, 0) / real.length)} · макс {show(peak)}</small>}
    </section>
  );
}

export function Charts() {
  const [points, setPoints] = useState(() => +(localStorage.getItem("points") ?? "300"));
  const [data, setData] = useState<Data | null>(null);
  const [pick, setPick] = useState(false);
  const read = () => invoke<Data>("monitor_data", { points }).then(setData).catch(() => {});
  useEffect(() => { read(); const i = setInterval(read, 1000); return () => clearInterval(i); }, [points]);
  if (!data) return null;
  const toggle = (id: string, on: boolean) => invoke("monitor_show", { id, show: on }).then(read);
  const extra: [string, string][] = [["cores", "Ядра процессора"], ["top", "Прожорливые программы"]];
  return (
    <>
      <div className="bar">
        {[[60, "1 минута"], [300, "5 минут"], [900, "15 минут"]].map(([n, text]) => <button key={n} className="chip" aria-pressed={points === n} onClick={() => { setPoints(+n); localStorage.setItem("points", String(n)); }}>{text}</button>)}
        <button className="chip" aria-expanded={pick} onClick={() => setPick(!pick)}>⚙ Датчики</button>
      </div>
      {pick && <section className="panel"><p>Отмеченные видны здесь и в приложении на телефоне.</p><div className="found">
        {[...data.list.map((s) => [s.id, s.name]), ...extra].map(([id, name]) => <label key={id} className="check"><input type="checkbox" checked={!data.off.includes(id)} onChange={(e) => toggle(id, e.target.checked)} />{name}</label>)}
      </div></section>}
      <div className="sensors">{data.list.filter((s) => !s.off).map((s) => <Chart key={s.id} s={s} points={data.points} />)}</div>
      {data.cores.length > 0 && <section className="panel"><h2>Ядра процессора</h2><div className="cores">{data.cores.map((c, i) => <div key={i} title={`Поток ${i + 1}: ${c}%`}><i style={{ height: `${c}%` }} /></div>)}</div></section>}
      {data.top.length > 0 && <section className="panel"><h2>Прожорливые программы</h2>{data.top.map(([n, cpu, mem]) => <div key={n} className="bar head"><span>{n}</span><span>ЦП {cpu.toFixed(1)}% · {mem} МБ</span></div>)}</section>}
    </>
  );
}
