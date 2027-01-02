export const names = ["CPU", "RAM", "GPU", "VRAM", "Темп. GPU", "Мощность", "FPS", "Темп. CPU", "Частота GPU", "Вентилятор"];
export const units = ["%", "%", "%", "%", " °C", " Вт", "", " °C", " МГц", " об/мин"];
const defaults = { key: "Ctrl+Shift+O", corner: 0, opacity: 85, show: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], temp: 85, memory: 95, row: false, temps: false, notify: true };
export type Config = typeof defaults;
export const load = (): Config => { try { return { ...defaults, ...JSON.parse(localStorage.getItem("cfg") ?? "{}") }; } catch { return defaults; } };
export const store = (c: Config) => { try { localStorage.setItem("cfg", JSON.stringify(c)); } catch { /* до перезапуска */ } };
export const warnings = (v: (number | null)[], c: Config) => [
  (v[4] ?? 0) >= c.temp ? `Видеокарта нагрелась до ${v[4]} °C` : "",
  (v[1] ?? 0) >= c.memory ? "Заканчивается оперативная память" : "",
  (v[3] ?? 0) >= c.memory ? "Заканчивается видеопамять" : "",
].filter(Boolean);
