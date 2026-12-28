/** Provincia y localidad a partir del código postal (España). */
import { isPostalCodeServed, STORE_CONFIG, type StoreConfig } from "./store-config";

export const PROVINCES: Record<string, string> = {
  "01": "Álava", "02": "Albacete", "03": "Alicante", "04": "Almería", "05": "Ávila", "06": "Badajoz", "07": "Illes Balears", "08": "Barcelona",
  "09": "Burgos", "10": "Cáceres", "11": "Cádiz", "12": "Castellón", "13": "Ciudad Real", "14": "Córdoba", "15": "A Coruña", "16": "Cuenca",
  "17": "Girona", "18": "Granada", "19": "Guadalajara", "20": "Gipuzkoa", "21": "Huelva", "22": "Huesca", "23": "Jaén", "24": "León",
  "25": "Lleida", "26": "La Rioja", "27": "Lugo", "28": "Madrid", "29": "Málaga", "30": "Murcia", "31": "Navarra", "32": "Ourense",
  "33": "Asturias", "34": "Palencia", "35": "Las Palmas", "36": "Pontevedra", "37": "Salamanca", "38": "Santa Cruz de Tenerife", "39": "Cantabria",
  "40": "Segovia", "41": "Sevilla", "42": "Soria", "43": "Tarragona", "44": "Teruel", "45": "Toledo", "46": "Valencia", "47": "Valladolid",
  "48": "Bizkaia", "49": "Zamora", "50": "Zaragoza", "51": "Ceuta", "52": "Melilla",
};

export const provinceOf = (postalCode: string): string | null => PROVINCES[postalCode.trim().slice(0, 2)] ?? null;

export type PostalStatus = "incomplete" | "invalid" | "not_served" | "ok";

/** Estado de un código postal mientras se escribe. */
export function checkPostalCode(value: string, config: StoreConfig = STORE_CONFIG): PostalStatus {
  const cp = value.trim();
  if (!/^\d{5}$/.test(cp)) return /^\d{0,4}$/.test(cp) ? "incomplete" : "invalid";
  if (!provinceOf(cp)) return "invalid";
  return config.shipping && isPostalCodeServed(config.shipping, "ES", cp) ? "ok" : "not_served";
}

const cache = new Map<string, Promise<Record<string, string[]>>>();

/** Localidades de un código postal (ficheros estáticos de /cp). Vacío si no se conoce. */
export async function townsOf(postalCode: string, load: typeof fetch = fetch): Promise<string[]> {
  if (!/^\d{5}$/.test(postalCode)) return [];
  const prefix = postalCode.slice(0, 2);
  if (!cache.has(prefix)) {
    cache.set(prefix, load(`/cp/${prefix}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => { cache.delete(prefix); return {}; }));
  }
  return (await cache.get(prefix)!)[postalCode] ?? [];
}
