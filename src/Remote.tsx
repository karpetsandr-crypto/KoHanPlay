import { useEffect, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { invoke } from "@tauri-apps/api/core";
import { Notice } from "./Notice";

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

// карточка раздела: что это, готово ли, и одна кнопка следующего шага
function Card({ title, ok, status, children }: { title: string; ok: boolean; status: string; children?: ReactNode }) {
  return (
    <section className="panel">
      <div className="bar head"><h2>{title}</h2><span className={ok ? "state ok" : "state"}>{ok ? "✓ " : ""}{status}</span></div>
      {children}
    </section>
  );
}

export function Remote() {
  const [info, setInfo] = useState<[boolean, string, number] | null>(null);
  const [[paired, configured, hasCamera], setReady] = useState<[boolean, boolean, boolean]>([false, false, false]);
  const [running, setRunning] = useState<boolean | null>(null);
  const [camera, setCamera] = useState("");
  const [lost, setLost] = useState("");
  const [away, setAway] = useState<[string, string]>(["", ""]);
  const [on, setOn] = useState(() => localStorage.getItem("away") === "1");
  const [qr, setQr] = useState(false);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const load = () => {
    invoke<[boolean, string, number]>("remote_info").then(setInfo).catch((e) => setMsg(String(e)));
    invoke<[boolean, boolean, boolean]>("remote_status").then(setReady).catch(() => {});
    invoke<boolean | null>("sunshine_status").then(setRunning).catch(() => {});
    invoke<string>("webcam_url").then(setCamera).catch(() => {});
    invoke<[string, string]>("tunnel_info").then(setAway).catch(() => {});
  };
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, []);
  const act = async (cmd: string, ok: string, args?: Record<string, unknown>) => {
    try { setMsg("Выполняю…"); await invoke(cmd, args); setMsg(ok); load(); return true; } catch (e) { setMsg(String(e)); return false; }
  };
  const games = async () => {
    try { setMsg("Добавляю игры…"); const n = await invoke<number>("sunshine_games"); setMsg(n ? `Добавлено игр: ${n}` : "Новых игр нет"); } catch (e) { setMsg(String(e)); }
  };
  const enable = (value: boolean) => {
    if (!value) { setOn(false); localStorage.setItem("away", "0"); setQr(false); } else setQr(true);
    act("remote_enable", "Готово", { on: value });
  };
  const outside = (value: boolean) => { setOn(value); localStorage.setItem("away", value ? "1" : "0"); act(value ? "tunnel_start" : "tunnel_stop_cmd", "Готово"); };
  if (!info) return <Notice text={msg} />;
  const [enabled, home, code] = info;
  const offline = home === "http://:8765";
  const stream = running === true && configured;
  return (
    <>
      <Notice text={msg} />

      <Card title="Телефон" ok={enabled && paired} status={!enabled ? "Выключено" : paired ? "Подключён" : "Ждёт телефон"}>
        <p>Игры, пульт и нагрузка ПК прямо с телефона.</p>
        {!enabled && <button className="primary" onClick={() => enable(true)}>Подключить телефон</button>}
        {enabled && offline && <p role="status">ПК не подключён к сети: подключитесь к Wi-Fi или кабелю.</p>}
        {enabled && !offline && (qr || !paired) && <><p>Откройте KoHanPlay на телефоне и нажмите «Сканировать QR».</p><Qr home={home} away={away[0]} code={code} /></>}
        {enabled && paired && <button className="chip" onClick={() => setQr(!qr)}>{qr ? "Скрыть QR" : "Добавить ещё телефон"}</button>}
        {enabled && <details><summary>Подробнее</summary>
          <p>Адрес: <strong>{home}</strong><br />Код: <strong>{code}</strong><br />Телефон должен быть в той же сети. Если Windows спросит, разрешите доступ в частных сетях.</p>
          <button className="chip" onClick={() => enable(false)}>Выключить и отвязать все телефоны</button>
        </details>}
      </Card>

      <Card title="Игра на телефоне" ok={stream} status={running === null ? "Не установлено" : !configured ? "Не настроено" : running ? "Готово" : "Остановлено"}>
        <p>{stream ? "На телефоне откройте игру и нажмите «Играть на телефоне»." : "Картинка игры передаётся на телефон или телевизор."}</p>
        {running === null && <button className="primary" onClick={() => act("sunshine_install", "Завершите установку в открывшемся окне")}>Установить</button>}
        {running !== null && !configured && <button className="primary" onClick={() => act("sunshine_setup", "Подтвердите запрос Windows и подождите несколько секунд")}>Настроить</button>}
        {running === false && configured && <button className="primary" onClick={() => act("sunshine_service", "Подтвердите запрос Windows", { start: true })}>Запустить</button>}
        <details><summary>Подробнее</summary>
          <p>Работает на программе Sunshine.</p>
          <div className="bar">
            <button className="chip" onClick={() => act("gamepad_install", "Завершите установку в открывшемся окне и перезагрузите компьютер")}>Установить драйверы геймпада</button>
            <button className="chip" onClick={games}>Добавить игры в трансляцию</button>
            {running && <button className="chip" onClick={() => act("sunshine_service", "Подтвердите запрос Windows", { start: false })}>Остановить</button>}
            {configured && <button className="chip" onClick={() => act("sunshine_setup", "Подтвердите запрос Windows")}>Настроить заново</button>}
          </div>
          <p>Если PIN не передался сам, введите его здесь:</p>
          <div className="bar">
            <input aria-label="PIN из телефона" placeholder="PIN из телефона" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
            <button className="act" disabled={pin.length < 4} onClick={async () => { if (await act("sunshine_pin", "Телефон подключён", { pin })) setPin(""); }}>Подтвердить</button>
          </div>
        </details>
      </Card>

      <Card title="Вне дома" ok={!!away[0]} status={away[0] ? "Готово" : on && enabled ? "Настраивается" : "Выключено"}>
        <p>{away[0] ? "Телефон получит внешний адрес сам, когда один раз подключится дома." : "Управление и игра не из дома. Нужен бесплатный аккаунт Tailscale."}</p>
        {!enabled && <p>Сначала подключите телефон.</p>}
        {enabled && !on && <button className="primary" onClick={() => outside(true)}>Включить</button>}
        {enabled && on && !away[0] && (away[1] ? <Wizard error={away[1]} retry={() => act("tunnel_start", "Проверяю…")} /> : <p>Подключаюсь…</p>)}
        {enabled && on && <details><summary>Подробнее</summary>
          {away[0] && <p>Внешний адрес: <strong>{away[0]}</strong></p>}
          <div className="bar">
            {away[0] && <button className="chip" onClick={() => act("remote_pair_away", "5 минут: введите в телефоне внешний адрес и код из раздела «Телефон»")}>Привязать телефон из чужой сети</button>}
            <button className="chip" onClick={() => outside(false)}>Выключить</button>
          </div>
        </details>}
      </Card>

      <Card title="Камера" ok={hasCamera && !!camera && camera !== lost} status={!hasCamera ? "Не добавлена" : camera && camera !== lost ? "Идёт с телефона" : "Ждёт телефон"}>
        <p>{hasCamera ? "На телефоне откройте «Пульт» → «Телефон как камера»: здесь всё включится само. Потом выберите камеру «DirectShow Softcam» в Discord или браузере." : "Телефон станет веб-камерой и микрофоном этого ПК."}</p>
        {!hasCamera && <button className="primary" onClick={() => act("cam_register", "Подтвердите запрос Windows и дождитесь окна с результатом")}>Добавить камеру</button>}
        {camera && camera === lost && <div className="bar"><span>Нет картинки с телефона. Экран камеры должен быть открыт, VPN выключен.</span><button className="chip" onClick={() => setLost("")}>Повторить</button></div>}
        {camera && camera !== lost && <img src={camera} alt="Видео с телефона" style={{ maxWidth: "100%", borderRadius: 12 }} onError={() => setLost(camera)} />}
        <details><summary>Подробнее</summary>
          {camera && <p>Адрес телефона: {camera}</p>}
          <div className="bar">
            {camera && <button className="chip" onClick={() => act("cam_start", "Камера включена", { url: camera })}>Перезапустить камеру</button>}
            <button className="chip" onClick={() => act("cam_stop", "Выключено")}>Выключить</button>
            {hasCamera && <button className="chip" onClick={() => act("cam_register", "Подтвердите запрос Windows")}>Добавить заново</button>}
            <button className="chip" onClick={() => page("https://vb-audio.com/Cable/")}>Микрофон: установить VB-CABLE</button>
          </div>
          <p>Микрофоном в программах выберите «CABLE Output».</p>
        </details>
      </Card>
    </>
  );
}
