import { useEffect, useState } from "react";

interface Props {
  /** Precio más bajo y más alto del listado. */
  range: [number, number];
  min: number | null;
  max: number | null;
  onChange: (min: number | null, max: number | null) => void;
}

/** Dos tiradores sobre la misma barra; son dos <input type="range"> normales. */
export default function PriceRange({ range: [lo, hi], min, max, onChange }: Props) {
  const [from, setFrom] = useState(min ?? lo);
  const [to, setTo] = useState(max ?? hi);
  useEffect(() => setFrom(min ?? lo), [min, lo]);
  useEffect(() => setTo(max ?? hi), [max, hi]);
  if (hi - lo < 10) return null;

  const pct = (v: number) => ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * 100;
  // Se aplica al soltar: arrastrando no cambia el listado a cada paso
  const commit = () => onChange(from <= lo ? null : from, to >= hi ? null : to);

  return (
    <div className="pr">
      <p className="pr__out" aria-hidden="true"><span>Desde {from} €</span><span>Hasta {to} €</span></p>
      <div className="pr__track" style={{ "--a": `${pct(from)}%`, "--b": `${pct(to)}%` } as React.CSSProperties}>
        <input type="range" min={lo} max={hi} value={from} aria-label="Precio mínimo" aria-valuetext={`${from} euros`}
          onChange={(e) => setFrom(Math.min(Number(e.target.value), to - 1))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
        <input type="range" min={lo} max={hi} value={to} aria-label="Precio máximo" aria-valuetext={`${to} euros`}
          onChange={(e) => setTo(Math.max(Number(e.target.value), from + 1))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      </div>
    </div>
  );
}
