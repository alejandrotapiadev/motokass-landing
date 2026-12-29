/**
 * «Tu moto»: la que elige el cliente en /recambios. Se guarda solo en su
 * dispositivo (localStorage `mk_moto`) y sirve para decirle qué le vale.
 */
import type { EquipmentProduct } from "./types";

export interface Bike {
  slug: string;
  name: string;
  /** null = no lo sabe. */
  year: number | null;
}

const KEY = "mk_moto";
export const FIRST_YEAR = 2010;

/** «Rieju MR Racing 300i 2026»: el nombre del catálogo puede llevar ya el año. */
export const bikeLabel = ({ name, year }: Pick<Bike, "name" | "year">): string => {
  const base = name.replace(/\s+20\d\d$/, "");
  return year ? `${base} ${year}` : base;
};

/** Sin año, basta con el modelo. Sin límites de año, vale para todos. */
export const fitsBike = (p: Pick<EquipmentProduct, "compatibleModels" | "compatibleFrom" | "compatibleTo">, bike: Pick<Bike, "slug" | "year">): boolean =>
  p.compatibleModels.includes(bike.slug) && (bike.year == null || (bike.year >= (p.compatibleFrom ?? 0) && bike.year <= (p.compatibleTo ?? 9999)));

/** «2021–2026», «desde 2021», «hasta 2019» o "". */
export const yearsText = ({ compatibleFrom: from, compatibleTo: to }: Pick<EquipmentProduct, "compatibleFrom" | "compatibleTo">): string =>
  from && to ? (from === to ? String(from) : `${from}–${to}`) : from ? `desde ${from}` : to ? `hasta ${to}` : "";

/** «Vale para tu Rieju MR Pro 300i 2024». Si no sabe el año y la pieza depende de él, se lo dice. */
export const fitText = (p: Pick<EquipmentProduct, "compatibleFrom" | "compatibleTo">, bike: Pick<Bike, "name" | "year">): string => {
  const years = bike.year == null ? yearsText(p) : "";
  return `Vale para tu ${bikeLabel(bike)}${years && ` (${years})`}`;
};

export function readBike(): Bike | null {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return b && typeof b.slug === "string" && typeof b.name === "string" ? { slug: b.slug, name: b.name, year: typeof b.year === "number" ? b.year : null } : null;
  } catch {
    return null;
  }
}

export function saveBike(bike: Bike | null): void {
  try {
    if (bike) localStorage.setItem(KEY, JSON.stringify(bike));
    else localStorage.removeItem(KEY);
  } catch { /* sin almacenamiento: hay que elegirla cada vez */ }
}

export const sparesUrl = ({ slug, year }: Pick<Bike, "slug" | "year">, type?: string): string =>
  `/recambios?${new URLSearchParams({ moto: slug, ...(year && { ano: String(year) }), ...(type && { tipo: type }) })}`;
