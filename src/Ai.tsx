import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Specs } from "./Optimize";
import { Notice } from "./Notice";

type Msg = [fromAi: boolean, text: string, sent?: string];
const walk = "Совет по прохождению без спойлеров";

// **жирный**, *курсив*, `код`, заголовки и списки без вставки HTML
function Rich({ text }: { text: string }) {
  return <>{text.split("\n").map((line, i) => {
    const head = /^#{1,4}\s+/.test(line);
    const clean = line.replace(/^#{1,4}\s+/, "").replace(/^(\s*)[*-]\s+/, "$1• ");
    const parts = clean.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/).map((p, j) =>
      p.startsWith("**") ? <strong key={j}>{p.slice(2, -2)}</strong> : p.length > 2 && p.startsWith("*") ? <em key={j}>{p.slice(1, -1)}</em> : p.startsWith("`") ? <code key={j}>{p.slice(1, -1)}</code> : p);
    return <div key={i} className={head ? "rich-head" : undefined}>{parts.length === 1 && !parts[0] ? "\u00a0" : parts}</div>;
  })}</>;
}

export function AiMode({ id, game, specs, gpu, fps, goal = "60" }: { id: number; game: string; specs: Specs; gpu: string; fps?: number; goal?: string }) {
  const [on, setOn] = useState(() => localStorage.getItem("ai") === "1");
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [question, setQuestion] = useState("");
  const [chat, setChat] = useState<Msg[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    if (!busy) return;
    setSeconds(0);
    const i = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(i);
  }, [busy]);
  useEffect(() => { invoke<boolean>("ai_has_key").then(setHasKey); }, []);
  useEffect(() => { setChat([]); }, [game]);
  // требования из Steam, чтобы ИИ не выдумывал их по памяти
  const [need, setNeed] = useState("");
  useEffect(() => {
    let live = true;
    setNeed("");
    invoke<{ min?: string; rec?: string } | null>("details", { id }).then((d) => {
      const clean = (h?: string) => (h ?? "").replace(/<br\s*\/?>|<\/li>/g, "; ").replace(/<[^>]*>/g, "").trim();
      if (live && d) setNeed([d.min && `Минимальные требования: ${clean(d.min)}`, d.rec && `Рекомендуемые: ${clean(d.rec)}`].filter(Boolean).join(" "));
    }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  const aim = goal === "beauty" ? "лучшая картинка при 60 FPS" : `${goal} FPS`;
  const rules = `Сегодня ${new Date().toLocaleDateString("ru-RU")}. Твои знания могут быть устаревшими: не утверждай, что игра не вышла, по памяти. Отвечай по-русски, кратко, по пунктам. Если не уверен, так и скажи.`;
  const pc = `Мой ПК: ${specs.cpu || "процессор неизвестен"}, ${gpu || "видеокарта неизвестна"}, ${specs.vram} ГБ VRAM, ${specs.ram} ГБ RAM, монитор ${specs.width}x${specs.height} ${specs.hz} Гц. Цель: ${aim}.${fps ? ` Сейчас в среднем ${fps} FPS.` : ""}`;
  const quick = [`Подбери настройки графики под ${aim}`, `Не хватает FPS до цели (${aim}), что делать?`, "Игра вылетает или тормозит", walk];
  // железо нужно только техническим вопросам
  const full = (text: string) => (text === walk ? `Игра: ${game}. ${rules}\n\n${text}` : `Игра: ${game}. ${pc} ${need} ${rules}\n\n${text}`);
  const ask = async (text: string) => {
    if (!text.trim() || busy) return;
    if (!hasKey) {
      try {
        await navigator.clipboard.writeText(full(text));
        await invoke("ai_window");
        setMsg("Вопрос скопирован. В открывшемся окне нажмите Ctrl+V и Enter");
      } catch (e) { setMsg(String(e)); }
      return;
    }
    const known = chat.some((m) => m[2]?.includes(pc));
    const sent = chat.length === 0 || (text !== walk && !known) ? full(text) : text;
    const next: Msg[] = [...chat, [false, text, sent]];
    setChat(next); setQuestion(""); setBusy(true); setMsg("");
    const mine = ++request.current;
    try {
      const reply = await invoke<string>("ai_ask", { chat: next.map((m) => [m[0], m[2] ?? m[1]]) });
      if (mine !== request.current) return;
      setChat([...next, [true, reply]]);
    } catch (e) { if (mine !== request.current) return; setMsg(String(e)); setChat(chat); setQuestion(text); }
    setBusy(false);
  };
  return (
    <div className="ai-mode">
      <label className="switch"><input type="checkbox" role="switch" checked={on} onChange={(e) => { setOn(e.target.checked); localStorage.setItem("ai", e.target.checked ? "1" : "0"); }} /><span />Режим ИИ</label>
      {on && (
        <section className="panel">
          <p>{hasKey ? "Чат в лаунчере. ИИ знает ваше железо и игру." : "Без ключа: вопрос копируется и открывается мини-окно Gemini."} ИИ может ошибаться.</p>
          <div className="bar">{quick.map((q) => <button key={q} className="chip" disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
          {chat.map(([ai, text], i) => <div key={i} className={ai ? "bubble ai-bubble" : "bubble"}>{ai ? <Rich text={text} /> : text}</div>)}
          {busy && <div className="bar"><span>Думаю… {seconds} с</span><button className="chip" onClick={() => { request.current++; setBusy(false); setChat(chat.slice(0, -1)); }}>Отменить</button></div>}
          <Notice text={msg} />
          <div className="bar">
            <input className="search" aria-label="Вопрос" placeholder="Задайте свой вопрос" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask(question)} />
            <button className="primary" disabled={busy} onClick={() => ask(question)}>{hasKey ? "Спросить" : "Открыть Gemini"}</button>
          </div>
          <details>
            <summary>{hasKey ? "Ключ сохранён" : "Чат прямо здесь: нужен бесплатный ключ"}</summary>
            <p>1. Получите ключ (вход через Google, «Create API key»). 2. Вставьте и сохраните. На бесплатном тарифе Google может использовать вопросы для обучения, не пишите личное.</p>
            <div className="bar">
              <button className="chip" onClick={() => invoke("pc_fix", { id: "open", value: "https://aistudio.google.com/app/apikey" })}>Получить ключ</button>
              <input aria-label="Ключ" type="password" placeholder="Вставьте ключ" value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="act" onClick={async () => { await invoke("ai_set_key", { value: key }); const added = !!key.trim(); setHasKey(added); setKey("");
                if (!added) return setMsg("Ключ удалён");
                setMsg("Проверяю ключ…");
                try { await invoke("ai_ask", { chat: [[false, "Ответь одним словом: да"]] }); setMsg("Ключ работает"); } catch (e) { setMsg(String(e)); } }}>{key ? "Сохранить" : "Удалить ключ"}</button>
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
