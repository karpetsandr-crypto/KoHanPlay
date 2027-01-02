// сообщение программы человеческими словами, а где можно — с кнопкой исправления
export type Fix = { when: RegExp; label: string; run: () => void };

const known: [RegExp, string][] = [
  [/os error (2|3)\b/, "Файл не найден. Возможно, программу переместили или удалили"],
  [/os error 5\b/, "Windows не дала доступ к файлу или папке"],
  [/os error 32\b/, "Файл занят другой программой. Закройте её и повторите"],
  [/os error 112\b/, "На диске не хватает места"],
  [/os error 740\b/, "Этой программе нужны права администратора"],
  [/os error 1223\b/, "Вы отменили запрос Windows"],
  [/Dns Failed|Connection Failed|Network Error|timed out|os error (10051|10060|10065)\b/i, "Нет связи с интернетом. Проверьте подключение и повторите"],
  [/database is locked|disk I\/O|malformed/i, "Не получилось записать данные. Перезапустите KoHanPlay"],
];

export function Notice({ text, fixes = [] }: { text: string; fixes?: Fix[] }) {
  if (!text) return null;
  const plain = known.find(([pattern]) => pattern.test(text))?.[1];
  const fix = fixes.find((f) => f.when.test(text));
  return (
    <div role="status" className="notice">
      <span title={plain ? text : undefined}>{plain ?? text}</span>
      {fix && <button className="chip" onClick={fix.run}>{fix.label}</button>}
    </div>
  );
}
