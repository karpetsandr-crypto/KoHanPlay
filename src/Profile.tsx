// профиль запуска и история игры в её карточке
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Notice } from "./Notice";

export function Profile({ id }: { id: number }) {
  const [p, setP] = useState<[boolean, boolean, string] | null>(null);
  const [apps, setApps] = useState<[string, number][]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => { invoke<[boolean, boolean, string]>("profile", { id }).then(setP).catch((e) => setMsg(String(e))); }, [id]);
  const mode = !p || p[2] === "" ? "global" : p[2] === "off" ? "off" : "own";
  useEffect(() => { if (mode === "own") invoke<[string, number][]>("apps").then(setApps).catch((e) => setMsg(String(e))); }, [mode]);
  if (!p) return <Notice text={msg} />;
  const [autosave, overlay, boost] = p;
  const store = (next: [boolean, boolean, string]) => {
    setP(next);
    invoke("set_profile", { id, autosave: next[0], overlay: next[1], boost: next[2] }).catch((e) => setMsg(String(e)));
  };
  const own: string[] = mode === "own" ? JSON.parse(boost).apps : [];
  const list = (names: string[]) => JSON.stringify({ apps: names, force: false, reopen: true });
  return (
    <section className="panel">
      <h2>Профиль запуска</h2>
      <Notice text={msg} />
      <label className="check"><input type="checkbox" checked={autosave} onChange={(e) => store([e.target.checked, overlay, boost])} />Копировать сохранения после выхода (пять последних)</label>
      <label className="check"><input type="checkbox" checked={overlay} onChange={(e) => store([autosave, e.target.checked, boost])} />Включать оверлей</label>
      <label>Игровой режим
        <select value={mode} onChange={(e) => store([autosave, overlay, e.target.value === "global" ? "" : e.target.value === "off" ? "off" : list([])])}>
          <option value="global">Общие настройки</option><option value="off">Ничего не закрывать</option><option value="own">Свой список программ</option>
        </select>
      </label>
      {mode === "own" && <div className="found">{[...new Set([...own, ...apps.map((a) => a[0])])].map((n) => <label key={n} className="check"><input type="checkbox" checked={own.includes(n)} onChange={(e) => store([autosave, overlay, list(e.target.checked ? [...own, n] : own.filter((x) => x !== n))])} />{n}</label>)}</div>}
    </section>
  );
}

export function History({ id, running }: { id: number; running: boolean }) {
  const [rows, setRows] = useState<[number, number, number | null, number | null][]>([]);
  useEffect(() => { invoke<[number, number, number | null, number | null][]>("history", { id }).then(setRows).catch(() => {}); }, [id, running]);
  const max = Math.max(...rows.map((r) => r[1]), 1);
  return (
    <section className="panel">
      <h2>История</h2>
      {!rows.length && <p>Появится после первой игры.</p>}
      {rows.map(([at, sec, avg, low]) => (
        <div key={at}>
          <div className="bar head"><span>{new Date(at * 1000).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}</span><span>{Math.round(sec / 60)} мин{avg !== null && ` · FPS ${avg}, минимум ${low}`}</span></div>
          <div className="meter" style={{ width: `${(sec / max) * 100}%` }} />
        </div>
      ))}
    </section>
  );
}
