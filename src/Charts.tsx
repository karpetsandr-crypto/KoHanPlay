import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Smartphone } from "lucide-react";
import { ConfirmButton } from "./Confirm";
import { load, warnings } from "./settings";
import { Notice } from "./Notice";

type Sensor = { id: string; name: string; unit: string; off: boolean; values: (number | null)[] };
type Data = { list: Sensor[]; points: number; top: [string, number, number][]; cores: number[]; off: string[] };
const show = (v: number) => (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toString());

// плитка открывает графики своей группы
const groups: [string, string, string[]][] = [
  ["cpu", "Процессор", ["cpu"]],
  ["gpu", "Видеокарта", ["gpu", "temp", "vram", "vramgb", "power", "clock", "mclock", "fan", "fanp"]],
  ["ram", "Память", ["ram", "ramgb", "swap"]],
  ["net", "Сеть", ["ping", "down", "up"]],
  ["game", "Игра", ["fps", "low"]],
  ["disk", "Диск", ["read", "write"]],
];

// отметка «показывать на телефоне»
function Phone({ off, onClick }: { off: boolean; onClick: () => void }) {
  return <button className="chip phone" aria-pressed={!off} title={off ? "Не показывается на телефоне" : "Показывается на телефоне"} onClick={onClick}><Smartphone size={14} />{off ? "" : "✓"}</button>;
}

function Chart({ s, points, toggle }: { s: Sensor; points: number; toggle: () => void }) {
  const real = s.values.filter((v): v is number => v != null);
  const now = s.values.at(-1), peak = Math.max(0, ...real);
  // проценты всегда до 100, остальное по самому большому значению
  const max = s.unit === "%" ? 100 : Math.max(peak * 1.15, 1);
  const start = points - s.values.length;
  const line = s.values.flatMap((v, i) => (v == null ? [] : [`${start + i},${100 - (v / max) * 100}`])).join(" ");
  const net = s.id === "down" || s.id === "up";
  return (
    <section className="panel chart">
      <div className="bar head"><h2>{s.name}</h2><strong>{now != null ? `${show(now)} ${s.unit}` : "—"}</strong><Phone off={s.off} onClick={toggle} /></div>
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
  const [alerts, setAlerts] = useState<string[]>([]);
  const [open, setOpen] = useState(() => localStorage.getItem("group") ?? "cpu");
  const [msg, setMsg] = useState("");
  const read = () => {
    invoke<Data>("monitor_data", { points }).then(setData).catch(() => {});
    invoke<(number | null)[]>("stats").then((v) => setAlerts(warnings(v, load()))).catch(() => {});
  };
  useEffect(() => { read(); const i = setInterval(read, 1000); return () => clearInterval(i); }, [points]);
  if (!data) return null;
  const toggle = (id: string, on: boolean) => invoke("monitor_show", { id, show: on }).then(read);
  const every = [...data.list.map((s) => s.id), "cores", "top"];
  const all = (on: boolean) => every.reduce<Promise<unknown>>((p, id) => p.then(() => invoke("monitor_show", { id, show: on })), Promise.resolve()).then(read);
  const pick = (id: string) => { setOpen(id); localStorage.setItem("group", id); };
  const now = (id: string) => data.list.find((s) => s.id === id)?.values.at(-1) ?? null;
  const val = (id: string, unit: string) => { const v = now(id); return v == null ? "—" : `${Math.round(v)}${unit}`; };
  const level = (v: number | null, warn: number, bad: number) => (v == null ? "" : v >= bad ? "bad" : v >= warn ? "mid" : "good");
  const tiles: Record<string, [string, string, string]> = {
    cpu: [val("cpu", "%"), "загрузка", level(now("cpu"), 90, 98)],
    gpu: [val("gpu", "%"), now("temp") == null ? "загрузка" : val("temp", " °C"), level(now("temp"), 80, 87)],
    ram: [val("ram", "%"), now("ramgb") == null ? "занято" : `${now("ramgb")!.toFixed(1)} ГБ`, level(now("ram"), 85, 93)],
    net: [val("ping", " мс"), now("down") == null ? "пинг" : `↓ ${show(now("down")!)} МБ/с`, level(now("ping"), 80, 150) || "bad"],
    game: [val("fps", " FPS"), now("low") == null ? "когда идёт игра" : `просадки ${val("low", "")}`, ""],
    disk: [now("read") == null ? "—" : `${show(now("read")!)}`, now("write") == null ? "чтение, МБ/с" : `запись ${show(now("write")!)} МБ/с`, ""],
  };
  const heavy: Record<string, string> = { cpu: "Процессор перегружен", ram: "Память почти заполнена", gpu: "Видеокарта греется", net: "Высокий пинг или нет интернета" };
  const problems = alerts.length ? alerts : Object.keys(heavy).filter((k) => tiles[k][2] === "bad").map((k) => heavy[k]);
  const ids = groups.find((g) => g[0] === open)?.[2];
  const charts = data.list.filter((s) => !ids || ids.includes(s.id));
  const close = (name: string) => invoke("app_close", { name }).then(() => setMsg(`Закрываю ${name}`)).catch((e) => setMsg(String(e)));
  return (
    <>
      <p role="status" className={`verdict ${problems.length ? "mid" : "good"}`}>{problems.length ? problems.join(". ") : "Всё в норме"}</p>
      <div className="tiles">
        {groups.map(([id, title]) => (
          <button key={id} className={`tile ${tiles[id][2]}`} aria-pressed={open === id} onClick={() => pick(id)}>
            <small>{title}</small><b>{tiles[id][0]}</b><small>{tiles[id][1]}</small>
          </button>
        ))}
      </div>
      <div className="bar">
        {[[60, "1 минута"], [300, "5 минут"], [900, "15 минут"]].map(([n, text]) => <button key={n} className="chip" aria-pressed={points === n} onClick={() => { setPoints(+n); localStorage.setItem("points", String(n)); }}>{text}</button>)}
        <button className="chip" aria-pressed={open === "all"} onClick={() => pick(open === "all" ? "cpu" : "all")}>Все графики</button>
      </div>
      <div className="bar"><Smartphone size={16} /><span>Значок на графике: показывать на телефоне</span><button className="chip" onClick={() => all(true)}>Всё</button><button className="chip" onClick={() => all(false)}>Ничего</button></div>
      <div className="sensors">{charts.map((s) => <Chart key={s.id} s={s} points={data.points} toggle={() => toggle(s.id, s.off)} />)}</div>
      {!charts.length && <p>Эти датчики сейчас ничего не передают{open === "game" ? ": запустите игру" : ""}.</p>}
      {(open === "cpu" || open === "all") && data.cores.length > 0 && <section className="panel"><div className="bar head"><h2>Ядра процессора</h2><Phone off={data.off.includes("cores")} onClick={() => toggle("cores", data.off.includes("cores"))} /></div><div className="cores">{data.cores.map((c, i) => <div key={i} title={`Поток ${i + 1}: ${c}%`}><i style={{ height: `${c}%` }} /></div>)}</div></section>}
      {data.top.length > 0 && <section className="panel">
        <div className="bar head"><h2>Кто грузит компьютер</h2><Phone off={data.off.includes("top")} onClick={() => toggle("top", data.off.includes("top"))} /></div>
        <Notice text={msg} />
        {data.top.map(([n, cpu, mem]) => <div key={n} className="bar head"><span>{n}</span><span>ЦП {cpu.toFixed(1)}% · {mem} МБ</span><ConfirmButton className="chip" label="Закрыть" onConfirm={() => close(n)} /></div>)}
      </section>}
    </>
  );
}
