import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { score, scores } from "./gpu";
import { cpuScores } from "./cpu";
import type { Specs } from "./Optimize";

type Row = { name: string; need: string; mine: string; ok: boolean | null };

export function rows(html: string, specs: Specs, gpu: string): Row[] {
  const lines = html.replace(/<br\s*\/?>|<\/li>/g, "\n").replace(/<[^>]*>/g, "").split("\n");
  const out: Row[] = [];
  for (const line of lines) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const name = line.slice(0, i).replace("*", "").trim();
    const need = line.slice(i + 1).trim();
    if (!need) continue;
    const key = name.toLowerCase();
    if (/оперативная|память|memory/.test(key) && !/видео/.test(key)) {
      const gb = need.match(/(\d+)\s*(GB|ГБ)/i);
      out.push({ name: "Оперативная память", need, mine: `${specs.ram} ГБ`, ok: gb ? specs.ram >= +gb[1] : null });
    } else if (/видеокарта|graphics|видео/.test(key)) {
      const wanted = scores(need), mine = score(gpu);
      const vram = need.match(/(\d+)\s*(GB|ГБ)/i);
      const ok = wanted.length && mine !== undefined ? mine >= Math.min(...wanted) : vram && specs.vram ? specs.vram >= +vram[1] : null;
      out.push({ name: "Видеокарта", need, mine: `${gpu || "?"}, ${specs.vram || "?"} ГБ`, ok });
    } else if (/ос|операционная|os/.test(key) && /windows/i.test(need)) {
      out.push({ name: "Система", need, mine: "Windows 10/11", ok: /7|8|10|11/.test(need) ? true : null });
    } else if (/процессор|processor/.test(key)) {
      const wanted = cpuScores(need), mine = cpuScores(specs.cpu)[0];
      const ok = wanted.length && mine !== undefined ? mine >= Math.min(...wanted) : null;
      out.push({ name: "Процессор", need, mine: `${specs.cpu || "не определён"}${ok === null ? ", сравните сами" : ""}`, ok });
    }
  }
  return out;
}

export function Requirements({ id, specs, gpu }: { id: number; specs: Specs; gpu: string }) {
  const [info, setInfo] = useState<{ min?: string; rec?: string } | null | undefined>(undefined);
  const [best, setBest] = useState(true);
  useEffect(() => { setInfo(undefined); invoke<{ min?: string; rec?: string } | null>("details", { id }).then(setInfo).catch(() => setInfo(null)); }, [id]);
  if (info === undefined) return <p>Загружаю требования…</p>;
  const html = (best && info?.rec) || info?.min;
  if (!html) return <p>Требования этой игры в Steam не найдены.</p>;
  return (
    <div className="req">
      <div className="bar">
        <h2>Требования и ваш ПК</h2>
        {info?.rec && <><button className="chip" aria-pressed={best} onClick={() => setBest(true)}>Рекомендуемые</button><button className="chip" aria-pressed={!best} onClick={() => setBest(false)}>Минимальные</button></>}
      </div>
      {rows(html, specs, gpu).map((r) => (
        <div key={r.name} className={`req-row ${r.ok === null ? "unknown" : r.ok ? "yes" : "no"}`}>
          <strong>{r.ok === null ? "?" : r.ok ? "✓" : "✗"} {r.name}</strong>
          <span>Нужно: {r.need}</span>
          <span>У вас: {r.mine}</span>
        </div>
      ))}
    </div>
  );
}
