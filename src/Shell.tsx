// значок новостей и управление с геймпада
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { News, log } from "./News";

export function Bells() {
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState(() => localStorage.getItem("seen") !== log[0][0]);
  return (
    <>
      <button className="bell" aria-label="Новости и обновления" aria-expanded={open} onClick={() => { setOpen(!open); setFresh(false); localStorage.setItem("seen", log[0][0]); }}><Bell size={18} />{fresh && <i />}</button>
      {open && <div className="bell-panel"><News /></div>}
    </>
  );
}

// стрелки геймпада двигают выбор, A нажимает, B возвращает назад
export function useGamepad() {
  useEffect(() => {
    let held = "";
    const move = (dx: number, dy: number) => {
      // в режиме «с дивана» выбор не уходит под него
      const scope: ParentNode = document.querySelector(".couch") ?? document;
      const all = Array.from(scope.querySelectorAll<HTMLElement>("button,input,select,summary")).filter((e) => !(e as HTMLButtonElement).disabled && e.offsetParent && getComputedStyle(e).opacity !== "0");
      const from = document.activeElement?.getBoundingClientRect();
      if (!from || !(scope === document ? document.activeElement !== document.body : (scope as Element).contains(document.activeElement))) return all[0]?.focus();
      const next = all.map((e) => {
        const r = e.getBoundingClientRect();
        const x = r.x + r.width / 2 - from.x - from.width / 2, y = r.y + r.height / 2 - from.y - from.height / 2;
        const ahead = x * dx + y * dy;
        return { e, cost: ahead > 4 ? ahead + 2.5 * Math.abs(x * dy + y * dx) : Infinity };
      }).sort((a, b) => a.cost - b.cost)[0];
      if (next && next.cost < Infinity) { next.e.focus(); next.e.scrollIntoView({ block: "nearest" }); }
    };
    const timer = setInterval(() => {
      // пока фокус в игре, лаунчер на геймпад не реагирует
      const pad = document.hasFocus() ? navigator.getGamepads().find(Boolean) : null;
      if (!pad) return;
      const [x, y] = pad.axes;
      const key = pad.buttons[0]?.pressed ? "a" : pad.buttons[1]?.pressed ? "b" : pad.buttons[12]?.pressed || y < -0.6 ? "u" : pad.buttons[13]?.pressed || y > 0.6 ? "d" : pad.buttons[14]?.pressed || x < -0.6 ? "l" : pad.buttons[15]?.pressed || x > 0.6 ? "r" : pad.buttons[9]?.pressed ? "s" : "";
      if (key === held) return;
      held = key;
      if (key === "a") (document.activeElement as HTMLElement | null)?.click();
      if (key === "b") (document.querySelector<HTMLButtonElement>(".couch .exit") ?? Array.from(document.querySelectorAll<HTMLButtonElement>("main button")).find((e) => e.textContent?.startsWith("← Назад")))?.click();
      if (key === "s") dispatchEvent(new Event("couch"));
      if (key === "u") move(0, -1);
      if (key === "d") move(0, 1);
      if (key === "l") move(-1, 0);
      if (key === "r") move(1, 0);
    }, 90);
    // стрелки клавиатуры и пульта работают в режиме «с дивана»
    const arrows = (e: KeyboardEvent) => {
      const d = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, number[]>)[e.key];
      const couch = document.querySelector(".couch");
      if (!couch) return;
      if (e.key === "Escape") couch.querySelector<HTMLButtonElement>(".exit")?.click();
      if (d) { e.preventDefault(); move(d[0], d[1]); }
    };
    addEventListener("keydown", arrows);
    return () => { clearInterval(timer); removeEventListener("keydown", arrows); };
  }, []);
}
