import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Peer = { ipv4: string; hostname: string; cost: string; lat_ms: string };
const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
const stored = () => { try { return JSON.parse(localStorage.getItem("lan") ?? "{}"); } catch { return {}; } };

export function Lan() {
  const [cfg, setCfg] = useState({ name: "", secret: "", node: "tcp://public.easytier.cn:11010", relay: true, ...stored() });
  const [invite, setInvite] = useState("");
  const [peers, setPeers] = useState<Peer[]>([]);
  const [msg, setMsg] = useState("");
  const set = (part: object) => { const c = { ...cfg, ...part }; setCfg(c); localStorage.setItem("lan", JSON.stringify(c)); };
  useEffect(() => {
    const load = () => invoke<Peer[] | null>("lan_peers").then((p) => setPeers(Array.isArray(p) ? p : []));
    load();
    const i = setInterval(load, 3000);
    return () => clearInterval(i);
  }, []);
  const connect = async (c = cfg) => {
    setMsg("Подключаюсь… подтвердите запрос Windows");
    try { await invoke("lan_start", { name: c.name, secret: c.secret, node: c.node, relay: c.relay }); setMsg("Через несколько секунд вы появитесь в списке"); }
    catch (e) { setMsg(String(e)); }
  };
  const join = () => {
    const [tag, name, secret] = invite.trim().split(":");
    if (tag !== "kohanlan" || !name || !secret) return setMsg("Это не приглашение KoHanPlay");
    set({ name, secret });
    connect({ ...cfg, name, secret });
  };
  const me = peers.find((p) => p.cost === "Local");
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setMsg("Скопировано"));
  return (
    <>
      {msg && <p role="status">{msg}</p>}
      <section className="panel">
        <h2>Моя сеть</h2>
        <label>Название<input value={cfg.name} onChange={(e) => set({ name: e.target.value.trim() })} /></label>
        <label>Пароль<input value={cfg.secret} onChange={(e) => set({ secret: e.target.value.trim() })} /></label>
        <div className="bar">
          <button className="act" onClick={() => set({ name: `kohan-${random(6)}`, secret: random(16) })}>Придумать за меня</button>
          <button className="primary" onClick={() => connect()}>Подключиться</button>
          <button className="act" onClick={() => invoke("lan_stop").then(() => setMsg("Отключаюсь…"))}>Отключиться</button>
          <button className="act" disabled={!cfg.name || !cfg.secret} onClick={() => copy(`kohanlan:${cfg.name}:${cfg.secret}`)}>Скопировать приглашение</button>
        </div>
      </section>
      <section className="panel">
        <h2>Меня пригласили</h2>
        <div className="bar"><input aria-label="Приглашение" placeholder="Вставьте приглашение друга" value={invite} onChange={(e) => setInvite(e.target.value)} /><button className="act" onClick={join}>Войти в сеть</button></div>
      </section>
      <section className="panel">
        <h2>В сети</h2>
        {me && <div className="bar"><strong>Мой IP: {me.ipv4}</strong><button className="chip" onClick={() => copy(me.ipv4)}>Скопировать</button></div>}
        {!me && <p>Вы не подключены.</p>}
        {peers.filter((p) => p !== me && p.ipv4).map((p) => (
          <div key={p.ipv4} className="bar head"><span>{p.hostname}</span><span>{p.ipv4} · {p.lat_ms} мс</span><button className="chip" onClick={() => copy(p.ipv4)}>Копировать IP</button></div>
        ))}
      </section>
      <section className="panel">
        <label className="check"><input type="checkbox" checked={cfg.relay} onChange={(e) => set({ relay: e.target.checked })} />Помогать играм находить серверы. Использует сетевой драйвер WinDivert: если ругается античит или антивирус, выключите и подключитесь заново</label>
        <label>Узел для поиска друг друга<input value={cfg.node} onChange={(e) => set({ node: e.target.value.trim() })} /></label>
      </section>
    </>
  );
}
