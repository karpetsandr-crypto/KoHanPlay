// график по дням и плитки последнего сеанса на главной
const time = (s: number) => (s < 60 ? "0 мин" : s < 3600 ? `${Math.round(s / 60)} мин` : `${(s / 3600).toFixed(1)} ч`);
const weekday = (ago: number) => new Date(Date.now() - ago * 86400000).toLocaleDateString("ru-RU", { weekday: "short" });

// days: секунды за 14 дней, нулевой элемент это сегодня
export function Week({ days }: { days: number[] }) {
  if (days.length < 14) return null;
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const now = sum(days.slice(0, 7)), before = sum(days.slice(7, 14));
  const max = Math.max(...days.slice(0, 7), 1);
  const diff = now - before;
  return (
    <>
      <p><b>За 7 дней: {time(now)}</b> · {Math.abs(diff) < 60 ? "столько же, сколько неделей раньше" : `на ${time(Math.abs(diff))} ${diff > 0 ? "больше" : "меньше"}, чем неделей раньше`}</p>
      <div className="days">
        {[6, 5, 4, 3, 2, 1, 0].map((d) => (
          <div key={d} title={time(days[d])}>
            <span><i style={{ height: `${(days[d] / max) * 100}%` }} /></span>
            <small>{d === 0 ? "сегодня" : weekday(d)}</small>
          </div>
        ))}
      </div>
    </>
  );
}

// отчёт хранится строкой вида «21 мин, GPU в среднем 29%, …, GPU до 47 °C»
export function Session({ name, report }: { name: string; report: string }) {
  const tiles = report.split(", ").map((part): [string, string] => {
    const avg = part.match(/^(.+) в среднем (.+)$/);
    if (avg) return [`${avg[1]}, в среднем`, avg[2]];
    const max = part.match(/^(.+) до (.+)$/);
    return max ? [`${max[1]}, максимум`, max[2]] : ["Время", part];
  });
  return (
    <>
      <p><b>Последний сеанс:</b> {name}</p>
      <div className="facts">{tiles.map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
    </>
  );
}
