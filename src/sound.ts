// тихие звуки интерфейса: синтезируются на лету, файлов нет
let audio: AudioContext | null = null;
export const soundOn = () => { try { return localStorage.getItem("sound") !== "0"; } catch { return true; } };
export const setSound = (on: boolean) => { try { localStorage.setItem("sound", on ? "1" : "0"); } catch { /* до перезапуска */ } };

export function blip(from = 520, to = 660, length = 0.07) {
  if (!soundOn()) return;
  try {
    audio ??= new AudioContext();
    audio.resume();
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.035, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + length);
  } catch { /* звука нет, и ладно */ }
}

// один обработчик на все кнопки
export function clicks() {
  const f = (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b || b.disabled) return;
    if (b.closest("nav")) blip(420, 720, 0.09);
    else if (b.classList.contains("primary")) blip(520, 880, 0.12);
    else blip();
  };
  addEventListener("click", f, true);
  return () => removeEventListener("click", f, true);
}
