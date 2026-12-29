/**
 * Buscador global (puro). Indexa motos, equipamiento y blog en documentos
 * homogéneos y devuelve resultados agrupados.
 *
 * Entiende consultas tipo:
 *   "casco negro"      → equipamiento, categoría cascos, color negro
 *   "Rieju"            → motos Rieju + productos de la marca Rieju
 *   "guantes talla L"  → guantes con talla L disponible
 *   "bota 44"          → botas con la 44 en stock
 *   "pantalon"         → pantalones (singular, plural y sin tilde)
 *   "alpinstars"       → Alpinestars (una errata), solo si no hay nada exacto
 */
import type { EquipmentProduct, MotorcycleProduct } from "./types";
import { AVAILABILITY_LABEL } from "./types";
import { EQUIPMENT_CATEGORIES, SPARES_CATEGORY, categoryUrl } from "./equipment-categories";
import { EQUIPMENT_USES, productUses, useUrl } from "./equipment-uses";

export type SearchGroup = "motorcycle" | "equipment" | "blog";

export interface SearchDoc {
  group: SearchGroup;
  id: string;
  title: string;
  subtitle: string;
  url: string;
  image: string | null;
  price: number | null;
  /** Texto normalizado donde se busca. */
  haystack: string;
  /** Solo el título normalizado, para puntuar. */
  titleNorm: string;
  colors: string[];
  /** Tallas con stock (equipamiento). */
  sizesInStock: string[];
  sizes: string[];
}

export interface BlogDocInput {
  slug: string;
  title: string;
  description: string;
  category: string;
  image?: string | null;
  tags?: string[];
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Singulariza de forma simple (cascos→casco, guantes→guante, pantalones→pantalon). */
function stem(w: string): string {
  if (w.length > 5 && /[nrldjz]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es") && !w.endsWith("ies")) return w.slice(0, -1);
  if (w.length > 3 && w.endsWith("s")) return w.slice(0, -1);
  return w;
}

const STOP = new Set(["de", "del", "la", "el", "los", "las", "para", "con", "en", "y", "un", "una", "por"]);

const COLOR_WORDS: Record<string, string> = {
  negro: "negro", negra: "negro", negros: "negro", negras: "negro",
  blanco: "blanco", blanca: "blanco", blancos: "blanco", blancas: "blanco",
  rojo: "rojo", roja: "rojo", rojos: "rojo", rojas: "rojo",
  azul: "azul", azules: "azul",
  gris: "gris", grises: "gris",
  verde: "verde", verdes: "verde",
  amarillo: "amarillo", amarilla: "amarillo", amarillos: "amarillo",
  naranja: "naranja", naranjas: "naranja",
  rosa: "rosa", rosas: "rosa",
  marron: "marron", marrones: "marron",
  plata: "plata", plateado: "plata",
};

const SIZE_TOKENS = new Set(["xxs", "xs", "s", "m", "l", "xl", "xxl", "2xl", "3xl", "4xl"]);

/** Otras formas de pedir lo mismo. */
const SYNONYMS: Record<string, string[]> = {
  cross: ["off-road", "enduro", "motocross"],
  motocross: ["off-road", "enduro"],
  mx: ["off-road", "enduro", "motocross"],
  jersey: ["camiseta"],
  maillot: ["camiseta"],
  calzado: ["botas"],
  mascara: ["gafas"],
  pinlock: ["casco"],
  repuesto: ["recambio", "recambios"],
  repuestos: ["recambio", "recambios"],
  nino: ["infantil"],
  nina: ["infantil"],
  ninos: ["infantil"],
};

/** Un número suelto entre 28 y 48 puede ser una talla de bota o de pantalón. */
const isLooseSize = (w: string) => /^\d{2}$/.test(w) && Number(w) >= 28 && Number(w) <= 48;

export interface ParsedQuery {
  terms: string[];
  colors: string[];
  sizes: string[];
  /** Números que pueden ser talla (bota 44) o parte de un nombre. */
  numbers: string[];
}

export function parseQuery(q: string): ParsedQuery {
  const words = normalize(q).split(" ").filter(Boolean);
  const terms: string[] = [];
  const colors: string[] = [];
  const sizes: string[] = [];
  const numbers: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "talla" && words[i + 1]) {
      sizes.push(words[++i].toUpperCase());
      continue;
    }
    if (SIZE_TOKENS.has(w) && w.length <= 4 && (w !== "s" || words.length > 1)) {
      sizes.push(w.toUpperCase());
      continue;
    }
    if (COLOR_WORDS[w]) {
      colors.push(COLOR_WORDS[w]);
      continue;
    }
    if (STOP.has(w)) continue;
    if (isLooseSize(w)) {
      numbers.push(w);
      continue;
    }
    terms.push(w);
  }
  return { terms, colors, sizes, numbers };
}

/* ─────────────── Construcción del índice ─────────────── */

export function motorcycleToDoc(m: MotorcycleProduct): SearchDoc {
  const cc = m.specs.cilindrada_cc ? `${m.specs.cilindrada_cc}cc ${m.specs.cilindrada_cc} cc` : "";
  const text = [m.brand, m.name, m.category, m.subcategory, m.segments.join(" "), cc, m.specs.tipo_motor, "moto motos"]
    .filter(Boolean)
    .join(" ");
  return {
    group: "motorcycle",
    id: m.id,
    title: m.name,
    subtitle: [m.brand, m.category, m.specs.cilindrada_cc ? `${m.specs.cilindrada_cc} cc` : null].filter(Boolean).join(" · "),
    url: m.url,
    image: m.images[0] ?? null,
    price: m.price,
    haystack: normalize(text),
    titleNorm: normalize(m.name),
    colors: [],
    sizesInStock: [],
    sizes: [],
  };
}

export function equipmentToDoc(p: EquipmentProduct, categoryName?: string): SearchDoc {
  const colors = p.colors.map((c) => normalize(c.name));
  const sizesInStock = p.variants.length
    ? [...new Set(p.variants.filter((v) => v.stock > 0 && v.size).map((v) => v.size!.toUpperCase()))]
    : p.stock > 0 ? p.sizes.map((s) => s.toUpperCase()) : [];
  const text = [
    p.brand, p.name, p.model, p.category, categoryName, p.type, p.subcategory, p.tags.join(" "), colors.join(" "),
    productUses(p).map((u) => EQUIPMENT_USES.find((x) => x.slug === u)?.name).join(" "),
    p.gender === "infantil" ? "infantil" : "", p.homologation ? "homologado homologados" : "",
    p.sku, p.ean, p.variants.map((v) => [v.sku, v.ean].filter(Boolean).join(" ")).join(" "),
  ]
    .filter(Boolean)
    .join(" ");
  return {
    group: "equipment",
    id: p.id,
    title: p.name,
    subtitle: [p.brand, categoryName ?? p.category, AVAILABILITY_LABEL[p.availability]].filter(Boolean).join(" · "),
    url: p.url,
    image: p.images[0] ?? null,
    price: p.price,
    haystack: normalize(text),
    titleNorm: normalize(p.name),
    colors,
    sizesInStock,
    sizes: p.sizes.map((s) => s.toUpperCase()),
  };
}

export function blogToDoc(b: BlogDocInput): SearchDoc {
  return {
    group: "blog",
    id: `blog-${b.slug}`,
    title: b.title,
    subtitle: b.category,
    url: `/blog/${b.slug}`,
    image: b.image ?? null,
    price: null,
    haystack: normalize([b.title, b.description, b.category, (b.tags ?? []).join(" ")].join(" ")),
    titleNorm: normalize(b.title),
    colors: [],
    sizesInStock: [],
    sizes: [],
  };
}

/* ─────────────── Búsqueda ─────────────── */

/** true si a y b difieren como mucho en una letra (añadida, quitada o cambiada). */
function oneTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const ra = a.slice(i), rb = b.slice(i);
  return ra.slice(1) === rb.slice(1) || ra === rb.slice(1) || ra.slice(1) === rb;
}

export function termMatches(term: string, haystackWords: string[], fuzzy = false): boolean {
  const options = [term, ...(SYNONYMS[term] ?? [])];
  return options.some((opt) => {
    const t = stem(opt);
    return haystackWords.some(
      (w) =>
        w.startsWith(opt) ||
        stem(w).startsWith(t) ||
        (opt.length >= 4 && w.includes(opt)) ||
        (fuzzy && opt.length >= 5 && (oneTypo(opt, w) || oneTypo(t, stem(w)))),
    );
  });
}

function scoreDoc(doc: SearchDoc, q: ParsedQuery, fuzzy = false): number {
  const words = doc.haystack.split(" ");
  const titleWords = doc.titleNorm.split(" ");

  // Filtros de atributo (color / talla) solo aplican a productos con atributos
  if (q.sizes.length) {
    if (doc.group !== "equipment") return 0;
    if (!q.sizes.some((s) => doc.sizesInStock.includes(s))) return 0;
  }
  // Número suelto: en equipamiento es una talla con stock; en motos y blog, una palabra más
  for (const n of q.numbers) {
    const hit = doc.group === "equipment" ? doc.sizesInStock.includes(n) || words.includes(n) : words.includes(n);
    if (!hit) return 0;
  }
  if (q.colors.length) {
    const colorHit = q.colors.some((c) => doc.colors.some((dc) => dc.includes(c)) || words.includes(c));
    if (!colorHit) return 0;
  }

  if (!q.terms.length) return q.sizes.length || q.colors.length || q.numbers.length ? 1 : 0;

  let score = 0;
  for (const term of q.terms) {
    if (!termMatches(term, words, fuzzy)) return 0; // AND
    score += termMatches(term, titleWords, fuzzy) ? 3 : 1;
    if (titleWords[0]?.startsWith(term)) score += 1;
  }
  return score;
}

export interface CategoryHit {
  label: string;
  url: string;
}

/** Categorías, tipos y usos que encajan con lo buscado («bota» → Botas, Botas off-road…). */
export function matchCategories(query: string, limit = 4): CategoryHit[] {
  const { terms, numbers, sizes } = parseQuery(query);
  if (!terms.length) return [];
  const size = numbers[0] ?? sizes[0];
  const out: CategoryHit[] = [];
  for (const c of EQUIPMENT_CATEGORIES.filter((x) => x.active)) {
    const words = normalize(`${c.name} ${c.slug} ${c.singular}`).split(" ");
    if (!terms.some((t) => termMatches(t, words))) continue;
    if (c.slug === SPARES_CATEGORY) {
      out.push({ label: "Recambios por modelo", url: "/recambios" });
      continue;
    }
    const param = c.slug === "botas" ? "bota" : c.slug === "pantalones" && numbers[0] ? "pantalon" : "talla";
    out.push({ label: size ? `${c.name} en talla ${size}` : c.name, url: size ? `${categoryUrl(c.slug)}?${param}=${encodeURIComponent(size)}` : categoryUrl(c.slug) });
    for (const t of c.types.slice(0, 2)) out.push({ label: `${c.name} · ${t.label}`, url: categoryUrl(c.slug, t.value) });
  }
  for (const u of EQUIPMENT_USES) {
    if (terms.some((t) => termMatches(t, normalize(`${u.name} ${u.types.join(" ")}`).split(" ")))) out.push({ label: u.name, url: useUrl(u.slug) });
  }
  return [...new Map(out.map((h) => [h.url, h])).values()].slice(0, limit);
}

export interface SearchResults {
  query: string;
  parsed: ParsedQuery;
  groups: Record<SearchGroup, SearchDoc[]>;
  total: number;
  /** true si no había nada exacto y los resultados toleran una errata. */
  approximate: boolean;
}

export function search(docs: SearchDoc[], query: string, limitPerGroup = 6): SearchResults {
  const parsed = parseQuery(query);
  const groups: Record<SearchGroup, SearchDoc[]> = { motorcycle: [], equipment: [], blog: [] };
  if (!parsed.terms.length && !parsed.colors.length && !parsed.sizes.length && !parsed.numbers.length) {
    return { query, parsed, groups, total: 0, approximate: false };
  }
  const run = (fuzzy: boolean) =>
    docs
      .map((d) => ({ d, s: scoreDoc(d, parsed, fuzzy) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);

  let scored = run(false);
  const approximate = !scored.length;
  if (approximate) scored = run(true);

  for (const { d } of scored) if (groups[d.group].length < limitPerGroup) groups[d.group].push(d);
  return { query, parsed, groups, total: scored.length, approximate: approximate && scored.length > 0 };
}

export const GROUP_LABEL: Record<SearchGroup, string> = {
  motorcycle: "Motos",
  equipment: "Equipamiento",
  blog: "Blog",
};
