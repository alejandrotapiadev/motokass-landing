import type { MeasureKind } from "../../lib/catalog/equipment-categories";

/** Dónde va el metro (en rojo). Dibujos propios, sin librería. */
const BODY: Record<MeasureKind, string> = {
  cabeza: "M66 196v-28c-18-14-28-34-28-60 0-44 32-76 76-76 42 0 70 28 72 66l14 28c2 4 0 7-4 8l-12 3v20c0 10-7 17-17 17h-19v22 M148 104v8",
  mano: "M84 200v-24C70 164 60 148 51 131L38 108c-5-9 7-17 14-9l26 28V47a9 9 0 0 1 18 0v46 M96 93V33a9 9 0 0 1 18 0v58 M114 91V41a9 9 0 0 1 18 0v54 M132 95V61a8.500 8.500 0 0 1 17 0v76c0 20-7 29-14 39v24",
  pie: "M82 24v86c-14 10-19 24-16 38 2 9 8 14 17 14h88c13 0 20-8 17-17-4-12-20-16-34-22-17-7-30-18-32-35V24 M52 18v146h152",
  cintura: "M62 24c4 34 15 58 14 84-1 22-14 40-14 88 M158 24c-4 34-15 58-14 84 1 22 14 40 14 88 M110 196v-26",
  pecho: "M96 20v14c0 9-35 9-45 20-9 10-12 44-14 82 M124 20v14c0 9 35 9 45 20 9 10 12 44 14 82 M67 88c2 36 0 70 0 108 M153 88c-2 36 0 70 0 108",
};
const TAPE: Record<MeasureKind, { line: string; ticks: string }> = {
  cabeza: { line: "M39 92c34 14 104 16 146-4", ticks: "M58 98v7M76 102v7M94 104v7M112 104v7M130 103v7M148 100v7M166 95v7" },
  mano: { line: "M77 116c22 9 50 9 72 0", ticks: "M88 119v7M100 121v7M113 122v7M126 121v7M138 119v7" },
  pie: { line: "M56 186h132", ticks: "M56 178v16M78 186v7M100 186v7M122 186v7M144 186v7M166 186v7M188 178v16" },
  cintura: { line: "M76 108c20 9 48 9 68 0", ticks: "M88 111v7M99 113v7M110 114v7M121 113v7M132 111v7" },
  pecho: { line: "M67 100c26 10 60 10 86 0", ticks: "M80 104v7M95 106v7M110 107v7M125 106v7M140 104v7" },
};

export default function MeasureDrawing({ measure, size = 190 }: { measure: MeasureKind; size?: number }) {
  return (
    <svg viewBox="0 0 220 220" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={BODY[measure]} />
      <path d={TAPE[measure].line} stroke="#D7261E" strokeWidth="7" />
      <path d={TAPE[measure].ticks} stroke="#D7261E" strokeWidth="2.4" />
    </svg>
  );
}
