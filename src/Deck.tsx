import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SkipBack, SkipForward, Play, Pause, Volume2, Mic, MicOff, Sun } from "lucide-react";

type State = { audio: { devices?: { id: string; name: string; on: boolean }[]; muted?: boolean | null; volume?: number | null }; monitors: { value: number; soft: boolean }[] };
type Track = { title: string; artist: string; playing: boolean } | null;

export function Deck() {
  const [state, setState] = useState<State | null>(null);
  const [track, setTrack] = useState<Track>(null);
  const read = () => invoke<State>("deck_state").then(setState).catch(() => {});
  const playing = () => invoke<Track>("now_playing").then(setTrack).catch(() => {});
  useEffect(() => {
    read(); playing();
    // яркость по DDC читается медленно, поэтому реже
    const a = setInterval(() => document.hasFocus() && read(), 10000), b = setInterval(playing, 2000);
    return () => { clearInterval(a); clearInterval(b); };
  }, []);
  const act = (cmd: string, key = "", value = 0) => invoke("deck_do", { cmd, key, value }).then(() => setTimeout(() => { read(); playing(); }, 250)).catch(() => {});
  const audio = state?.audio;
  return (
    <>
      <section className="panel player">
        <h2>Плеер</h2>
        <p><b>{track?.title || "Ничего не играет"}</b>{track?.artist && <span>{track.artist}</span>}</p>
        <div className="deck-keys">
          <button aria-label="Назад" onClick={() => act("media", "prev")}><SkipBack size={20} /></button>
          <button className="primary" aria-label="Пауза или пуск" onClick={() => act("media", "play")}>{track?.playing ? <Pause size={22} /> : <Play size={22} />}</button>
          <button aria-label="Дальше" onClick={() => act("media", "next")}><SkipForward size={20} /></button>
        </div>
      </section>
      <section className="panel deck">
        <h2>Пульт</h2>
        {audio?.volume != null && <label><span><Volume2 size={16} /> Громкость {audio.volume}%</span><input key={audio.volume} type="range" defaultValue={audio.volume} onChange={(e) => act("volume", "", +e.target.value)} /></label>}
        {audio?.devices && audio.devices.length > 0 && <select aria-label="Куда идёт звук" value={audio.devices.find((d) => d.on)?.id} onChange={(e) => act("output", e.target.value)}>{audio.devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        {audio?.muted != null && <button className="chip" aria-pressed={!audio.muted} onClick={() => act("mic")}>{audio.muted ? <MicOff size={16} /> : <Mic size={16} />} Микрофон {audio.muted ? "выключен" : "включён"}</button>}
        {state?.monitors.map((m, i) => <label key={i}><span><Sun size={16} /> Монитор {i + 1}{m.soft ? " (программно)" : ""}</span><input key={m.value} type="range" min={m.soft ? 50 : 0} defaultValue={m.value} onChange={(e) => act("bright", String(i), +e.target.value)} /></label>)}
      </section>
    </>
  );
}
