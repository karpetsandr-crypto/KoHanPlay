import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { Paperclip } from "lucide-react";
import { ConfirmButton } from "./Confirm";
import { accept, answer, create, forget, invite, join, leave, mine, others, say, sendFile, settings, useLan, viewing } from "./lanStore";
import { Notice } from "./Notice";

const size = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} ГБ` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} МБ` : `${Math.ceil(n / 1024)} КБ`);
const ping = (ms: string) => (+ms < 60 ? "good" : +ms < 150 ? "mid" : "bad");

export function Lan() {
  const s = useLan();
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const chat = useRef<HTMLDivElement>(null);
  const me = mine(s);
  const friends = others(s);
  const online = new Set(friends.map((p) => p.hostname));
  const away = Object.entries(s.room?.seen ?? {}).filter(([host]) => !online.has(host));
  const copy = (value: string, done: string) => navigator.clipboard.writeText(value).then(() => setNote(done));

  useEffect(() => { viewing(true); return () => viewing(false); }, []);
  useEffect(() => { if (!s.me) invoke<string>("pc_name").then((n) => settings({ me: n })).catch(() => {}); }, []);
  useEffect(() => { chat.current?.scrollTo(0, chat.current.scrollHeight); }, [s.messages.length]);
  // файл перетащили на друга
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type !== "drop") return;
      const { x, y } = payload.position;
      const ip = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)?.closest<HTMLElement>("[data-ip]")?.dataset.ip;
      if (ip) payload.paths.forEach((path) => sendFile(ip, path));
      else setNote("Перетащите файл на имя друга в списке");
    });
    return () => { stop.then((f) => f()); };
  }, []);

  const pick = async (ip: string) => {
    const paths = await open({ multiple: true, title: "Что отправить" });
    (Array.isArray(paths) ? paths : paths ? [paths] : []).forEach((p) => sendFile(ip, p));
  };
  const send = () => { const t = text.trim(); if (t) { setText(""); say(t); } };

  const more = (
    <details>
      <summary>Настройки сети</summary>
      <label className="check"><input type="checkbox" checked={s.relay} onChange={(e) => settings({ relay: e.target.checked })} />Помогать играм находить серверы. Если ругается античит или антивирус, выключите и войдите заново</label>
      <label>Узел для поиска друг друга<input value={s.node} onChange={(e) => settings({ node: e.target.value.trim() })} /></label>
    </details>
  );

  if (!s.room) return (
    <>
      <Notice text={s.error || note} fixes={s.room ? [{ when: /подключиться/, label: "Переподключиться", run: () => join(s.room!) }] : []} />
      <section className="panel">
        <label>Ваше имя<input value={s.me} maxLength={30} onChange={(e) => settings({ me: e.target.value })} /></label>
        <form className="bar" onSubmit={(e) => { e.preventDefault(); create(title.trim() || `Комната ${s.me}`); }}>
          <input aria-label="Название новой комнаты" placeholder="Название комнаты" maxLength={40} value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="primary">Создать комнату</button>
        </form>
        <form className="bar" onSubmit={(e) => { e.preventDefault(); if (!accept(code)) setNote("Это не приглашение KoHanPlay"); }}>
          <input aria-label="Приглашение" placeholder="Приглашение от друга" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="act">Войти</button>
        </form>
      </section>
      {s.rooms.length > 0 && (
        <section className="panel">
          <h2>Мои комнаты</h2>
          {s.rooms.map((r) => (
            <div key={r.id} className="member">
              <span><b>{r.title}</b><small>{Object.values(r.seen).join(", ")}</small></span>
              <button className="act" onClick={() => join(r)}>Войти</button>
              <ConfirmButton className="chip" label="Удалить" onConfirm={() => forget(r.id)} />
            </div>
          ))}
        </section>
      )}
      <section className="panel">{more}</section>
    </>
  );

  return (
    <>
      <Notice text={s.error || note} fixes={s.room ? [{ when: /подключиться/, label: "Переподключиться", run: () => join(s.room!) }] : []} />
      <section className="panel">
        <div className="bar room-head">
          <h2>{s.room.title}</h2>
          <span className={`state${me ? " ok" : ""}`}>{me ? "В сети" : s.connecting ? "Подключаюсь…" : "Нет связи"}</span>
          <button className="primary" onClick={() => copy(invite(s.room!), "Приглашение скопировано, отправьте его другу")}>Пригласить</button>
          <button className="act" onClick={leave}>Выйти</button>
        </div>
        {me && <div className="member"><span><b>{s.me}</b><small>это вы · {me.ipv4}</small></span><button className="chip" onClick={() => copy(me.ipv4, "Ваш IP скопирован")}>Копировать IP</button></div>}
        {friends.map((p) => (
          <div key={p.ipv4} className="member" data-ip={p.ipv4}>
            <i className={`dot ${ping(p.lat_ms)}`} />
            <span><b>{s.names[p.ipv4] || p.hostname.slice(3)}</b><small>{p.ipv4} · {Math.round(+p.lat_ms)} мс</small></span>
            <button className="chip" onClick={() => copy(p.ipv4, "IP скопирован")}>Копировать IP</button>
            <button className="chip" onClick={() => pick(p.ipv4)}><Paperclip size={14} />Файл</button>
          </div>
        ))}
        {away.map(([host, name]) => <div key={host} className="member away"><i className="dot" /><span><b>{name}</b><small>не в сети</small></span></div>)}
        {me && !friends.length && <p>Пока никого. Нажмите «Пригласить» и отправьте строку другу.</p>}
      </section>
      {s.transfers.length > 0 && (
        <section className="panel">
          <h2>Файлы</h2>
          {s.transfers.map((t) => (
            <div key={t.id} className="member">
              <span>
                <b>{t.file}</b>
                <small>{t.incoming ? `от ${t.who}` : `для ${t.who}`} · {size(t.size)} · {t.error ?? (t.path ? "получен" : t.sent ? "отправлен" : t.waiting ? "ждёт вашего ответа" : t.done ? `${Math.floor((t.done / t.size) * 100)}%` : t.incoming ? "начинаю" : "ждём, пока друг примет")}</small>
                {!t.error && !t.path && !t.sent && t.done > 0 && <progress value={t.done} max={t.size} />}
              </span>
              {t.waiting && <><button className="primary" onClick={() => answer(t.id, true)}>Принять</button><button className="act" onClick={() => answer(t.id, false)}>Отклонить</button></>}
              {t.path && <button className="chip" onClick={() => invoke("chat_folder")}>Открыть папку</button>}
            </div>
          ))}
        </section>
      )}
      <section className="panel">
        <h2>Чат</h2>
        <div className="chat" ref={chat}>
          {s.messages.map((m, i) => (
            <p key={i} className={m.mine ? "mine" : ""}>
              <small>{m.mine ? "Вы" : m.name} · {new Date(m.time).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}{m.lost ? " · не доставлено" : ""}</small>
              {m.text}
            </p>
          ))}
          {!s.messages.length && <p><small>Сообщения видят те, кто сейчас в комнате</small></p>}
        </div>
        <form className="bar" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input aria-label="Сообщение" placeholder="Сообщение" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="act">Отправить</button>
        </form>
      </section>
      <section className="panel">{more}</section>
    </>
  );
}
