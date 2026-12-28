/** «¿Cómo talla?» según las opiniones de quien lo compró. */
import type { EquipmentProduct } from "./types";

type Fit = EquipmentProduct["fit"];

/** 0 = todos dicen que talla pequeño, 50 = exacto, 100 = todos dicen que talla grande. */
export function fitPosition(fit: Fit): number | null {
  if (!fit?.votes) return null;
  return Math.round(50 + ((fit.large - fit.small) / fit.votes) * 50);
}

/** Con menos de tres votos no se resume: una sola opinión no es una tendencia. */
export function fitLabel(fit: Fit): string | null {
  if (!fit || fit.votes < 3) return null;
  const pos = fitPosition(fit)!;
  if (pos < 35) return "Talla pequeño";
  if (pos > 65) return "Talla grande";
  return "Talla exacta";
}
