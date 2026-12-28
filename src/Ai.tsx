import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Specs } from "./Optimize";

type Msg = [fromAi: boolean, text: string];
const quick = ["Подбери настройки графики", "Низкий FPS, что делать?", "Игра вылетает или тормозит", "Совет по прохождению без спойлеров"];

export function AiMode({ game, specs, gpu, fps }: { game: string; specs: Specs; gpu: string; fps?: number }) {
  const [on, setOn] = useState(() => localStorage.getItem("ai") === "1");
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [question, setQuestion] = useState("");
  const [chat, setChat] = useState<Msg[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { invoke<boolean>("ai_has_key").then(setHasKey); }, []);
  useEffect(() => { setChat([]); }, [game]);
  const context = `Мой ПК: ${gpu || "видеокарта неизвестна"}, ${specs.vram} ГБ VRAM, ${specs.ram} ГБ RAM, монитор ${specs.width}x${specs.height} ${specs.hz} Гц. Игра: ${game}.${fps ? ` Мой средний FPS сейчас: ${fps}.` : ""} Отвечай по-русски, кратко, по пунктам. Если не уверен в названии настройки, так и скажи.`;
  const ask = async (text: string) => {
    if (!text.trim() || busy) return;
    if (!hasKey) {
      try {
        await navigator.clipboard.writeText(`${context}\n\n${text}`);
        await invoke("ai_window");
        setMsg("Вопрос скопирован. В открывшемся окне нажмите Ctrl+V и Enter");
      } catch (e) { setMsg(String(e)); }
      return;
    }
    const next: Msg[] = [...chat, [false, text]];
    setChat(next); setQuestion(""); setBusy(true); setMsg("");
    try {
      const reply = await invoke<string>("ai_ask", { chat: next.map((m, i) => (i === 0 ? [m[0], `${context}\n\n${m[1]}`] : m)) });
      setChat([...next, [true, reply]]);
    } catch (e) { setMsg(String(e)); setChat(chat); setQuestion(text); }
    setBusy(false);
  };
  return (
    <div className="ai-mode">
      <label className="switch"><input type="checkbox" role="switch" checked={on} onChange={(e) => { setOn(e.target.checked); localStorage.setItem("ai", e.target.checked ? "1" : "0"); }} /><span />Режим ИИ</label>
      {on && (
        <section className="panel">
          <p>{hasKey ? "Чат в лаунчере. ИИ знает ваше железо и игру." : "Без ключа: вопрос копируется и открывается мини-окно Gemini."} ИИ может ошибаться.</p>
          <div className="bar">{quick.map((q) => <button key={q} className="chip" disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
          {chat.map(([ai, text], i) => <div key={i} className={ai ? "bubble ai-bubble" : "bubble"}>{text}</div>)}
          {busy && <p>Думаю…</p>}
          {msg && <p role="status">{msg}</p>}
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
