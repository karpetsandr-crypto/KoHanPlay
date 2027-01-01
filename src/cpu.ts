// прикидка уровня процессора по названию: поколение и класс, это не тест производительности
const ryzenEra: Record<string, number> = { "1": 7.5, "2": 8.5, "3": 10, "4": 10, "5": 11.5, "7": 13.5, "8": 13.5, "9": 14.5 };

export function cpuScores(text: string) {
  const out: number[] = [];
  const add = (era: number, tier: number, suffix: string) => out.push(era * 10 + (tier - 5) * 10 - (/^[UGY]/i.test(suffix) ? 20 : 0));
  for (const m of text.matchAll(/\bi([3579])[- ]?(\d{4,5})([a-z]*)/gi)) {
    const n = m[2];
    add(+(n.length === 5 || n[0] === "1" ? n.slice(0, 2) : n[0]), +m[1], m[3]);
  }
  for (const m of text.matchAll(/ultra\s*([579])[- ]?2\d\d([a-z]*)/gi)) add(15, +m[1], m[2]);
  for (const m of text.matchAll(/ryzen\s*([3579])\s*(?:pro\s*)?(\d)\d{3}([a-z]*)/gi)) if (ryzenEra[m[2]]) add(ryzenEra[m[2]], +m[1], m[3]);
  return out;
}
