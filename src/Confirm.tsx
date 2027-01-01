import { useState } from "react";

// опасное действие срабатывает только со второго нажатия
export function ConfirmButton({ label, className, onConfirm }: { label: string; className?: string; onConfirm: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button className={`${className ?? ""}${sure ? " danger" : ""}`} onBlur={() => setSure(false)}
      onClick={(e) => { e.stopPropagation(); if (!sure) return setSure(true); setSure(false); onConfirm(); }}>
      {sure ? "Нажмите ещё раз для подтверждения" : label}
    </button>
  );
}
