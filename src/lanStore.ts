// состояние комнаты живёт вне вкладки: чат и файлы приходят, пока открыта другая страница
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";

export type Room = { id: string; secret: string; title: string; seen: Record<string, string> };
export type Peer = { ipv4: string; hostname: string; cost: string; lat_ms: string };
export type Message = { name: string; text: string; time: number; mine?: boolean; lost?: boolean };
export type Transfer = { id: number; file: string; size: number; done: number; who: string; incoming: boolean; waiting?: boolean; path?: string; sent?: boolean; error?: string };

const read = <T,>(key: string, empty: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? empty; } catch { return empty; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* до перезапуска */ } };

const old = read("lan", {} as { name?: string; secret?: string; node?: string; relay?: boolean });
let state = {
  me: read("lanName", ""),
  node: old.node || "tcp://public.easytier.cn:11010",
  relay: old.relay ?? true,
  // сеть из прежней версии становится первой комнатой
  rooms: read<Room[]>("lanRooms", old.name && old.secret ? [{ id: old.name, secret: old.secret, title: old.name, seen: {} }] : []),
  room: null as Room | null,
  connecting: false,
  peers: [] as Peer[],
  names: {} as Record<string, string>,
  messages: [] as Message[],
  transfers: [] as Transfer[],
  unread: 0,
  open: false,
  error: "",
};
export type State = typeof state;

const listeners = new Set<() => void>();
const set = (part: Partial<State>) => { state = { ...state, ...part }; listeners.forEach((f) => f()); };
export const useLan = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => state);

const saveRooms = (rooms: Room[]) => { write("lanRooms", rooms); set({ rooms }); };
export const settings = (part: { me?: string; node?: string; relay?: boolean }) => {
  set(part);
  if (part.me !== undefined) { write("lanName", part.me); if (state.room) invoke("chat_start", { name: part.me }).catch(() => {}); }
  write("lan", { node: state.node, relay: state.relay });
};
// вкладка открыта: новые сообщения сразу прочитаны
export const viewing = (open: boolean) => set({ open, unread: open ? 0 : state.unread });

export const others = (s: State) => s.peers.filter((p) => p.cost !== "Local" && p.ipv4 && p.hostname.startsWith("pc-"));
export const mine = (s: State) => s.peers.find((p) => p.cost === "Local" && p.ipv4);
const nameOf = (ip: string) => state.names[ip] || others(state).find((p) => p.ipv4 === ip)?.hostname.slice(3) || ip;

const addMessage = (m: Message) => {
  if (!state.room) return;
  const messages = [...state.messages, m].slice(-200);
  write(`lanchat:${state.room.id}`, messages);
  set({ messages, unread: m.mine || state.open ? 0 : state.unread + 1 });
};

let timer = 0, started = 0, busy = false, tick = 0;
async function poll() {
  if (busy || !state.room) return;
  busy = true;
  try {
    const p = await invoke<Peer[] | null>("lan_peers");
    if (!state.room) return;
    const peers = Array.isArray(p) ? p.map((x) => ({ ...x, ipv4: (x.ipv4 ?? "").split("/")[0] })) : [];
    set({ peers });
    if (mine(state)) set({ connecting: false, error: "" });
    else if (state.connecting && Date.now() - started > 30000) set({ connecting: false, error: "Не получается подключиться. Проверьте интернет или выйдите и войдите снова" });
    // имена спрашиваем у новых, остальных перепроверяем раз в полминуты
    const again = tick++ % 10 === 0;
    for (const peer of others(state).filter((x) => again || !state.names[x.ipv4])) {
      const name = await invoke<string>("chat_name", { ip: peer.ipv4 }).catch(() => "");
      const room = state.room;
      if (!room) return;
      if (name && (state.names[peer.ipv4] !== name || room.seen[peer.hostname] !== name)) {
        const next = { ...room, seen: { ...room.seen, [peer.hostname]: name } };
        set({ room: next, names: { ...state.names, [peer.ipv4]: name } });
        saveRooms(state.rooms.map((r) => (r.id === next.id ? next : r)));
      }
    }
  } finally { busy = false; }
}

export async function join(room: Room) {
  clearInterval(timer);
  saveRooms([room, ...state.rooms.filter((r) => r.id !== room.id)]);
  set({ room, connecting: true, peers: [], names: {}, messages: read<Message[]>(`lanchat:${room.id}`, []), transfers: [], unread: 0, error: "" });
  try {
    await invoke("chat_start", { name: state.me });
    await invoke("lan_start", { name: room.id, secret: room.secret, node: state.node, relay: state.relay });
  } catch (e) { set({ room: null, connecting: false, error: String(e) }); return; }
  // пока ждали, из комнаты уже вышли
  if (state.room?.id !== room.id) { if (!state.room) invoke("lan_stop").catch(() => {}); return; }
  started = Date.now();
  timer = window.setInterval(poll, 3000);
}

export function leave() {
  clearInterval(timer);
  invoke("lan_stop").catch(() => {});
  set({ room: null, connecting: false, peers: [], messages: [], transfers: [], unread: 0, error: "" });
}

export const forget = (id: string) => { localStorage.removeItem(`lanchat:${id}`); saveRooms(state.rooms.filter((r) => r.id !== id)); };

const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
// название по-русски остаётся только в приглашении, сеть получает латинский код
export const create = (title: string) => join({ id: `kohan-${random(8)}`, secret: random(16), title, seen: {} });
export const invite = (r: Room) => `kohanlan:${r.id}:${r.secret}:${encodeURIComponent(r.title)}`;
export function accept(text: string) {
  const found = /kohanlan:([\w-]+):([\w-]+)(?::(\S*))?/.exec(text);
  if (!found) return false;
  const [, id, secret, coded] = found;
  let title = id;
  try { title = decodeURIComponent(coded || id).slice(0, 40); } catch { /* остаётся код */ }
  join({ id, secret, title, seen: state.rooms.find((r) => r.id === id)?.seen ?? {} });
  return true;
}

export async function say(text: string) {
  const ips = others(state).map((p) => p.ipv4);
  const delivered = ips.length ? await invoke<number>("chat_send", { ips, text }).catch(() => 0) : 0;
  addMessage({ name: state.me, text, time: Date.now(), mine: true, lost: !delivered });
}

export async function sendFile(ip: string, path: string) {
  try {
    const t = await invoke<{ id: number; file: string; size: number }>("chat_file", { ip, path });
    set({ transfers: [...state.transfers, { ...t, done: 0, who: nameOf(ip), incoming: false }] });
  } catch (e) { set({ error: String(e) }); }
}

export function answer(id: number, yes: boolean) {
  invoke("chat_answer", { id, accept: yes }).catch(() => {});
  set({ transfers: state.transfers.map((t) => (t.id === id ? { ...t, waiting: false, error: yes ? undefined : "отклонено" } : t)) });
}

const inTauri = "__TAURI_INTERNALS__" in window;
if (inTauri) {
  listen<{ ip: string; name: string; text: string }>("lan-chat", ({ payload: m }) => addMessage({ name: m.name || nameOf(m.ip), text: m.text, time: Date.now() }));
  listen<{ id: number; ip: string; name: string; file: string; size: number }>("lan-offer", async ({ payload: o }) => {
    if (!state.room) return void invoke("chat_answer", { id: o.id, accept: false });
    const who = o.name || nameOf(o.ip);
    set({ transfers: [...state.transfers, { id: o.id, file: o.file, size: o.size, done: 0, who, incoming: true, waiting: true }] });
    if (!state.open && (await isPermissionGranted())) sendNotification({ title: "KoHanPlay", body: `${who} отправляет файл ${o.file}` });
  });
  listen<Partial<Transfer> & { id: number }>("lan-progress", ({ payload: p }) =>
    set({ transfers: state.transfers.map((t) => (t.id === p.id ? { ...t, ...p, waiting: false, error: t.error ?? p.error } : t)) }));
}
