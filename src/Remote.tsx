import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { invoke } from "@tauri-apps/api/core";

const rule = `"nodeAttrs": [
    {"target": ["autogroup:member"], "attr": ["funnel"]},
],`;
const page = (url: string) => invoke("pc_fix", { id: "open", value: url });

function Wizard({ error, retry }: { error: string; retry: () => void }) {
  const funnel = /funnel/i.test(error);
  const https = /HTTPS must/i.test(error);
  const link = error.match(/https:\/\/\S+/)?.[0];
  if (!funnel && !https) return link
    ? <p><strong>Шаг 1 из 3: войдите в Tailscale</strong> <button className="act" onClick={() => page(link)}>Войти</button></p>
    : <div className="bar"><span>{error}</span><button className="chip" onClick={retry}>Повторить</button></div>;
  return (
    <>
      <p><strong>{https ? "Шаг 2 из 3: включите HTTPS" : "Шаг 3 из 3: разрешите доступ из интернета"}</strong></p>
      <p>{https ? "Откройте страницу, внизу в разделе HTTPS Certificates нажмите Enable HTTPS." : "Скопируйте текст. Откройте страницу, вставьте его сразу после первой скобки { и нажмите Save."}</p>
      <div className="bar">
        {funnel && <button className="act" onClick={() => navigator.clipboard.writeText(rule)}>Скопировать текст</button>}
        <button className="act" onClick={() => page(https ? "https://login.tailscale.com/admin/dns" : "https://login.tailscale.com/admin/acls/file")}>Открыть страницу</button>
        <button className="primary" onClick={retry}>Готово, проверить</button>
      </div>
    </>
  );
}

function Qr({ home, away, code }: { home: string; away: string; code: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    invoke<string>("pc_name").then((name) => {
      const q = new URLSearchParams({ name, url: home, away, code: String(code) });
      return QRCode.toDataURL(`kohan://add?${q}`, { width: 340, margin: 4, errorCorrectionLevel: "L" });
    }).then(setSrc);
  }, [home, away, code]);
  return src ? <img src={src} width={300} height={300} alt="QR-код для подключения телефона" /> : null;
}

export function Remote() {
  const [info, setInfo] = useState<[boolean, string, number] | null>(null);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [running, setRunning] = useState<boolean | null>(null);
  useEffect(() => { const f = () => invoke<boolean | null>("sunshine_status").then(setRunning).catch(() => {}); f(); const i = setInterval(f, 4000); return () => clearInterval(i); }, []);
  const [camera, setCamera] = useState("");
  const [lost, setLost] = useState("");
  useEffect(() => { const i = setInterval(() => invoke<string>("webcam_url").then(setCamera).catch(() => {}), 2000); return () => clearInterval(i); }, []);
  const load = () => invoke<[boolean, string, number]>("remote_info").then(setInfo);
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, []);
  const act = async (cmd: string, ok: string, args?: Record<string, unknown>) => {
    try { setMsg("Выполняю…"); await invoke(cmd, args); setMsg(ok); load(); return true; } catch (e) { setMsg(String(e)); return false; }
  };
  const [away, setAway] = useState<[string, string]>(["", ""]);
  const [on, setOn] = useState(() => localStorage.getItem("away") === "1");
  useEffect(() => { const i = setInterval(() => invoke<[string, string]>("tunnel_info").then(setAway), 2000); return () => clearInterval(i); }, []);
  const toggle = (v: boolean) => { setOn(v); localStorage.setItem("away", v ? "1" : "0"); act(v ? "tunnel_start" : "tunnel_stop_cmd", "Готово"); };
  const [far, setFar] = useState("");
  if (!info) return null;
  return (
    <>
      {msg && <p role="status">{msg}</p>}
      <section className="panel">
        <h2>Игра из чужой сети: по шагам</h2>
        <ol className="steps">
          <li className={info[0] ? "done" : ""}>Ниже включите «Разрешить управление».</li>
          <li>В блоке «Трансляция» нажмите «Установить», затем «Настроить» (один раз). Для геймпада нажмите «Драйверы геймпада» и перезагрузите ПК.</li>
          <li className={away[0] ? "done" : ""}>Включите «Управление через интернет» и войдите в Tailscale.</li>
          <li>Дома, по Wi-Fi: в телефоне «Сканировать QR».</li>
          <li>Вне дома в телефоне нажмите на игру → «Играть на телефоне» и войдите в тот же аккаунт.</li>
          <li>Появится PIN: введите его ниже и нажмите «3. Подключить».</li>
        </ol>
        <p>Пока вы вне дома, ПК должен быть включён, а KoHanPlay запущен.</p>
      </section>
      <section className="panel">
        <h2>Телефон как камера и микрофон (проба)</h2>
        <div className="bar">
          <button className="act" onClick={() => act("cam_register", "Подтвердите запрос Windows и дождитесь окна с результатом")}>1. Добавить камеру в Windows</button>
          <button className="primary" disabled={!camera} onClick={() => act("cam_start", "Камера включена", { url: camera })}>2. Включить</button>
          <button className="chip" onClick={() => act("cam_stop", "Выключено")}>Выключить</button>
          <button className="chip" onClick={() => invoke("pc_fix", { id: "open", value: "https://vb-audio.com/Cable/" })}>Для микрофона: установить VB-CABLE</button>
        </div>
        <p>{camera ? `Адрес телефона получен: ${camera}. ` : "Адрес от телефона ещё не приходил. "}Сначала нажмите «2. Включить», потом открывайте Discord или браузер. В программах выберите камеру «DirectShow Softcam», микрофон «CABLE Output».</p>
        {camera && camera === lost ? <div className="bar"><span>Нет картинки с {camera}. Экран камеры на телефоне должен быть открыт, телефон и ПК в одной сети Wi-Fi (не гостевой), VPN выключен.</span><button className="chip" onClick={() => setLost("")}>Повторить</button></div> : camera ?
          <img src={camera} alt="Видео с телефона" style={{ maxWidth: "100%", borderRadius: 12 }} onError={() => setLost(camera)} />
        : <p>В приложении откройте «Пульт» → «Телефон как камера».</p>}
      </section>
      <section className="panel">
        <h2>Управление с телефона</h2>
        <label className="check"><input type="checkbox" checked={info[0]} onChange={(e) => { if (!e.target.checked) { setOn(false); localStorage.setItem("away", "0"); } act("remote_enable", "Готово", { on: e.target.checked }); }} />Разрешить управление (выключение отвязывает все телефоны)</label>
        {info[0] && info[1] === "http://:8765" && <p role="status">ПК не подключён к сети: подключитесь к Wi-Fi или кабелю.</p>}
        {info[0] && info[1] !== "http://:8765" && <><p>На телефоне нажмите «Добавить по QR» и наведите камеру:</p><Qr home={info[1]} away={away[0]} code={info[2]} /></>}
        {info[0] && <p>Адрес: <strong>{info[1]}</strong><br />Код: <strong>{info[2]}</strong><br />Телефон должен быть в той же сети. Если Windows спросит, разрешите доступ в частных сетях.</p>}
      </section>
      {info[0] && <section className="panel">
        <h2>Доступ из чужой сети</h2>
        <label className="check"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />Управление через интернет (нужен бесплатный аккаунт Tailscale)</label>
        {away[0] && <p>Готово: <strong>{away[0]}</strong><br />Телефон получит адрес сам, когда один раз подключится дома.</p>}
        {!away[0] && on && !away[1] && <p>Подключаюсь…</p>}
        {!away[0] && on && away[1] && <Wizard error={away[1]} retry={() => act("tunnel_start", "Проверяю…")} />}
        {away[0] && <button className="act" onClick={() => act("remote_pair_away", "5 минут: введите в телефоне внешний адрес и код из этого раздела")}>Привязать телефон из чужой сети</button>}
      </section>}
      <section className="panel">
        <h2>Трансляция (Sunshine)</h2>
        <div className="bar">
          <span>{running === null ? "Не установлен" : running ? "● Работает" : "○ Остановлен"}</span>
          {running !== null && <button className="chip" onClick={() => act("sunshine_service", "Подтвердите запрос Windows", { start: !running })}>{running ? "Остановить" : "Запустить"}</button>}
        </div>
        <div className="bar">
          <button className="act" onClick={() => act("sunshine_install", "Завершите установку в открывшемся окне")}>1. Установить</button>
          <button className="act" onClick={() => act("sunshine_setup", "Подтвердите запрос Windows и подождите несколько секунд")}>2. Настроить</button>
          <button className="act" onClick={() => act("gamepad_install", "Завершите установку в открывшемся окне и перезагрузите компьютер")}>Драйверы геймпада</button>
          <input aria-label="PIN из телефона" placeholder="PIN из телефона" value={pin} inputMode="numeric" maxLength={4} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          <button className="act" disabled={pin.length < 4} onClick={async () => { if (await act("sunshine_pin", "Телефон подключён", { pin })) setPin(""); }}>3. Подключить</button>
          <button className="act" onClick={async () => { try { setMsg("Добавляю игры…"); const n = await invoke<number>("sunshine_games"); setMsg(n ? `Добавлено игр: ${n}` : "Новых игр нет"); } catch (e) { setMsg(String(e)); } }}>4. Добавить игры</button>
        </div>
      </section>
    </>
  );
}
