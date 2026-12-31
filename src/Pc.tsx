import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Monitor, Thermometer, Zap, Cpu } from "lucide-react";
import { useGpu } from "./Monitor";

export function Pc() {
  const [v, setV] = useState<(number | null)[]>([]);
  const [load, setLoad] = useState<number[]>([]);
  const gpu = useGpu();
  useEffect(() => {
    const read = () => invoke<(number | null)[]>("stats").then((s) => { setV(s); setLoad((h) => [...h.slice(-59), s[2] ?? s[0] ?? 0]); }).catch(() => {});
    read();
    const i = setInterval(read, 1000);
    return () => clearInterval(i);
  }, []);
  const rings: [string, number | null | undefined, string][] = [["CPU", v[0], "#1ea7ff"], ["GPU", v[2], "#c02bff"], ["RAM", v[1], "#23e88a"], ["VRAM", v[3], "#ff9a1f"]];
  const line = load.map((y, x) => `${x},${44 - y * 0.4}`).join(" ");
  const facts: [typeof Thermometer, string, number | null | undefined, string, string][] = [
    [Thermometer, "Температура GPU", v[4], "°C", "#5aa8ff"], [Zap, "Энергопотребление", v[5], " Вт", "#ffb21f"], [Cpu, "Процессор", v[7], "°C", "#c02bff"]];
  return (
    <section className="panel pcx">
      <h2><Monitor size={22} /> Ваш ПК</h2>
      <div className="pcx-rings">
        {rings.map(([n, value, color]) => value != null && (
          <div key={n}>
            <svg viewBox="0 0 64 64" style={{ color }}>
              <circle cx="32" cy="32" r="28" className="track" />
              <circle cx="32" cy="32" r="28" className="arc" strokeDasharray={`${(value / 100) * 175.9} 175.9`} />
            </svg>
            <span>{n}<b>{value}%</b></span>
          </div>
        ))}
      </div>
      <div className="pcx-facts">
        {facts.map(([Icon, n, value, unit, color]) => value != null && <div key={n}><Icon size={26} style={{ color }} /><span>{n}<b>{value}{unit}</b></span></div>)}
      </div>
      <svg className="pcx-chart" viewBox="0 0 59 48" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="pcxLine" x1="0" x2="1"><stop offset="0" stopColor="#1ea7ff" /><stop offset="1" stopColor="#c02bff" /></linearGradient>
          <linearGradient id="pcxFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8a2bff" stopOpacity=".65" /><stop offset="1" stopColor="#8a2bff" stopOpacity="0" /></linearGradient>
        </defs>
        {load.length > 1 && <><polygon fill="url(#pcxFill)" points={`0,48 ${line} ${load.length - 1},48`} /><polyline className="pcx-line" points={line} /></>}
      </svg>
      {gpu && <small>{gpu}</small>}
    </section>
  );
}
