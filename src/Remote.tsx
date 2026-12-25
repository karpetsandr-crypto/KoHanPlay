import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export function Remote() {
  const [info, setInfo] = useState<[boolean, string, number] | null>(null);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const load = () => invoke<[boolean, string, number]>("remote_info").then(setInfo);
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, []);
  const act = async (cmd: string, ok: string, args?: Record<string, unknown>) => {
    try { setMsg("Выполняю…"); await invoke(cmd, args); setMsg(ok); load(); } catch (e) { setMsg(String(e)); }
  };
  if (!info) return null;
  return (
    <>
      {msg && <p role="status">{msg}</p>}
      <section className="panel">
        <h2>Управление с телефона</h2>
        <label className="check"><input type="checkbox" checked={info[0]} onChange={(e) => act("remote_enable", "Готово", { on: e.target.checked })} />Разрешить управление (выключение отвязывает все телефоны)</label>
        {info[0] && <p>Адрес: <strong>{info[1]}</strong><br />Код: <strong>{info[2]}</strong><br />Телефон должен быть в той же сети. Если Windows спросит, разрешите доступ в частных сетях.</p>}
      </section>
      <section className="panel">
        <h2>Трансляция (Sunshine)</h2>
        <div className="bar">
          <button className="act" onClick={() => act("sunshine_install", "Дождитесь конца установки в чёрном окне")}>1. Установить</button>
          <button className="act" onClick={() => act("sunshine_setup", "Настроено")}>2. Настроить</button>
          <input aria-label="PIN из телефона" placeholder="PIN из телефона" value={pin} onChange={(e) => setPin(e.target.value)} />
          <button className="act" onClick={() => act("sunshine_pin", "Телефон подключён", { pin })}>3. Подключить</button>
          <button className="act" onClick={() => act("sunshine_games", "Игры добавлены в Moonlight")}>4. Добавить игры</button>
        </div>
      </section>
    </>
  );
}
