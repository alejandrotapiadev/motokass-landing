/**
 * Categorías de equipamiento — configuración declarativa.
 *
 * Para añadir una categoría nueva (monos, mochilas…) basta con añadir un objeto
 * a EQUIPMENT_CATEGORIES con `active: true`. Rutas, menú, footer, sitemap,
 * filtros, panel de productos y SEO se generan solos.
 */
import { EQUIPMENT_USES, useUrl } from "./equipment-uses";

export interface FilterOption {
  value: string;
  label: string;
}

/** Tipo de talla: decide el filtro («ropa y casco», «bota», «pantalón») y la guía de tallas. */
export type SizeGroup = "ropa" | "bota" | "pantalon";

/** Medida que se toma el cliente para la guía de tallas. */
export type MeasureKind = "cabeza" | "mano" | "pie" | "cintura" | "pecho";

export interface EquipmentCategory {
  slug: string;
  name: string;
  /** Nombre en singular, para textos tipo "Ver casco". */
  singular: string;
  /** «este casco», «estas botas»: para los títulos de la ficha. */
  thisOne: string;
  /** Icono de línea (clave de icons.ts). */
  icon: string;
  /** Grupo del mega menú. */
  menuGroup: "cascos" | "ropa" | "botas" | "accesorios" | "recambios";
  seo: { title: string; description: string };
  h1: string;
  subtitle: string;
  intro: string;
  /** Opciones del filtro "Tipo" específicas de la categoría. */
  types: FilterOption[];
  /** Orden recomendado de tallas para el selector. */
  sizeScale: string[];
  measure: MeasureKind | null;
  active: boolean;
  order: number;
}

const APPAREL_SIZES = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
const HELMET_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const BOOT_SIZES = ["34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46", "47", "48"];
const PANTS_SIZES = ["28", "30", "32", "34", "36", "38", "40", "42"];

export const EQUIPMENT_CATEGORIES: EquipmentCategory[] = [
  {
    slug: "cascos",
    name: "Cascos",
    singular: "casco",
    thisOne: "este casco",
    icon: "helmet",
    menuGroup: "cascos",
    seo: {
      title: "Cascos de moto en Ávila | Integral, modular, jet y off-road | MOTOKASS",
      description:
        "Cascos de moto integrales, modulares, jet, off-road y trial. Pruébatelos en nuestra tienda de Ávila o cómpralos online en MOTOKASS.",
    },
    h1: "Cascos para moto",
    subtitle: "Protección, comodidad y diseño para cada tipo de conducción.",
    intro:
      "El casco es la pieza más importante de tu equipamiento. Elige el tipo según cómo y dónde conduces: integral para carretera, modular si viajas, jet para ciudad y off-road o trial para el campo.",
    types: [
      { value: "integral", label: "Integral" },
      { value: "modular", label: "Modular" },
      { value: "jet", label: "Jet" },
      { value: "off-road", label: "Off-road" },
      { value: "trial", label: "Trial" },
      { value: "adventure", label: "Adventure" },
    ],
    sizeScale: HELMET_SIZES,
    measure: "cabeza",
    active: true,
    order: 1,
  },
  {
    slug: "guantes",
    name: "Guantes",
    singular: "guante",
    thisOne: "estos guantes",
    icon: "glove",
    menuGroup: "ropa",
    seo: {
      title: "Guantes de moto | Verano, invierno, off-road e impermeables | MOTOKASS",
      description:
        "Guantes de moto de verano, invierno, off-road, urbanos e impermeables. Encuentra tu talla en MOTOKASS Ávila.",
    },
    h1: "Guantes de moto",
    subtitle: "Agarre, tacto y protección en cada estación.",
    intro:
      "Unos buenos guantes protegen tus manos en caso de caída y te dan control sobre los mandos. Elige según la temporada y el tipo de conducción.",
    types: [
      { value: "verano", label: "Verano" },
      { value: "invierno", label: "Invierno" },
      { value: "off-road", label: "Off-road" },
      { value: "urbano", label: "Urbanos" },
      { value: "impermeable", label: "Impermeables" },
    ],
    sizeScale: APPAREL_SIZES,
    measure: "mano",
    active: true,
    order: 3,
  },
  {
    slug: "chaquetas",
    name: "Chaquetas",
    singular: "chaqueta",
    thisOne: "esta chaqueta",
    icon: "jacket",
    menuGroup: "ropa",
    seo: {
      title: "Chaquetas de moto | Textil, cuero, adventure y urbanas | MOTOKASS",
      description:
        "Chaquetas de moto textiles y de cuero para verano, invierno, adventure y ciudad. Equípate en MOTOKASS Ávila.",
    },
    h1: "Chaquetas de moto",
    subtitle: "Protección homologada con la comodidad que necesitas en cada ruta.",
    intro:
      "Una chaqueta de moto combina protecciones, resistencia a la abrasión y confort térmico. Textil para versatilidad, cuero para máxima resistencia.",
    types: [
      { value: "textil", label: "Textil" },
      { value: "cuero", label: "Cuero" },
      { value: "verano", label: "Verano" },
      { value: "invierno", label: "Invierno" },
      { value: "adventure", label: "Adventure" },
      { value: "urbana", label: "Urbana" },
    ],
    sizeScale: APPAREL_SIZES,
    measure: "pecho",
    active: true,
    order: 5,
  },
  {
    slug: "camisetas",
    name: "Camisetas",
    singular: "camiseta",
    thisOne: "esta camiseta",
    icon: "tshirt",
    menuGroup: "ropa",
    seo: {
      title: "Camisetas moteras y de marca | MOTOKASS Ávila",
      description: "Camisetas para motoristas y de tus marcas favoritas. Disponibles en MOTOKASS Ávila y online.",
    },
    h1: "Camisetas",
    subtitle: "Para cuando te bajas de la moto.",
    intro: "Camisetas de marca y lifestyle para llevar tu pasión por las motos también fuera de la carretera.",
    types: [
      { value: "manga-corta", label: "Manga corta" },
      { value: "manga-larga", label: "Manga larga" },
      { value: "tecnica", label: "Técnica" },
    ],
    sizeScale: APPAREL_SIZES,
    measure: "pecho",
    active: true,
    order: 7,
  },
  {
    slug: "botas",
    name: "Botas",
    singular: "bota",
    thisOne: "estas botas",
    icon: "boot",
    menuGroup: "botas",
    seo: {
      title: "Botas de moto | Touring, racing, off-road y adventure | MOTOKASS",
      description: "Botas de moto touring, racing, off-road y adventure. Protección para tobillos y pies en MOTOKASS Ávila.",
    },
    h1: "Botas de moto",
    subtitle: "Protección y sujeción desde el primer kilómetro.",
    intro:
      "Las botas de moto protegen tobillo, empeine y talón y mejoran el tacto con los mandos. Elige según tu estilo de conducción.",
    types: [
      { value: "touring", label: "Touring" },
      { value: "racing", label: "Racing" },
      { value: "off-road", label: "Off-road" },
      { value: "adventure", label: "Adventure" },
    ],
    sizeScale: BOOT_SIZES,
    measure: "pie",
    active: true,
    order: 4,
  },
  {
    slug: "pantalones",
    name: "Pantalones",
    singular: "pantalón",
    thisOne: "este pantalón",
    icon: "pants",
    menuGroup: "ropa",
    seo: { title: "Pantalones de moto | MOTOKASS", description: "Pantalones de moto de enduro, textiles, vaqueros y de cuero en MOTOKASS Ávila." },
    h1: "Pantalones de moto",
    subtitle: "Protección para las piernas sin renunciar a la comodidad.",
    intro: "Pantalones de enduro y pantalones con protecciones para carretera, viaje y ciudad.",
    types: [
      { value: "enduro", label: "Enduro" },
      { value: "textil", label: "Textil" },
      { value: "vaquero", label: "Vaquero" },
      { value: "cuero", label: "Cuero" },
    ],
    sizeScale: [...APPAREL_SIZES, ...PANTS_SIZES],
    measure: "cintura",
    active: true,
    order: 6,
  },
  {
    slug: "accesorios",
    name: "Accesorios",
    singular: "accesorio",
    thisOne: "este accesorio",
    icon: "bag",
    menuGroup: "accesorios",
    seo: {
      title: "Accesorios para motoristas | MOTOKASS Ávila",
      description: "Accesorios para motoristas: intercomunicadores, mochilas, antirrobos y más en MOTOKASS Ávila.",
    },
    h1: "Accesorios para moto",
    subtitle: "Los complementos que completan tu equipamiento.",
    intro: "Accesorios para ti y para tu moto: todo lo que hace cada salida más cómoda y segura.",
    types: [
      { value: "intercomunicador", label: "Intercomunicadores" },
      { value: "antirrobo", label: "Antirrobos" },
      { value: "mochila", label: "Mochilas y maletas" },
      { value: "limpieza", label: "Limpieza y cuidado" },
      { value: "otros", label: "Otros" },
    ],
    sizeScale: [],
    measure: null,
    active: true,
    order: 9,
  },
  {
    slug: "gafas",
    name: "Gafas",
    singular: "gafas",
    thisOne: "estas gafas",
    icon: "goggles",
    menuGroup: "cascos",
    seo: {
      title: "Gafas de enduro y motocross | Lentes y recambios | MOTOKASS",
      description: "Gafas off-road, lentes de recambio y accesorios para enduro y motocross en MOTOKASS Ávila y online.",
    },
    h1: "Gafas de moto",
    subtitle: "Ver bien también con polvo, barro y contraluz.",
    intro: "Gafas para casco abierto y off-road: comprueba que la montura entra en la abertura de tu casco y elige la lente según la luz.",
    types: [
      { value: "off-road", label: "Off-road" },
      { value: "lentes", label: "Lentes de recambio" },
      { value: "infantil", label: "Infantil" },
    ],
    sizeScale: [],
    measure: null,
    active: true,
    order: 2,
  },
  {
    slug: "protecciones",
    name: "Protecciones",
    singular: "protección",
    thisOne: "esta protección",
    icon: "shield",
    menuGroup: "accesorios",
    seo: { title: "Protecciones para moto | MOTOKASS", description: "Petos, rodilleras, espalderas y protecciones para moto en MOTOKASS Ávila." },
    h1: "Protecciones",
    subtitle: "Petos, espalderas, rodilleras y más.",
    intro: "Protecciones para completar tu equipamiento en carretera y off-road.",
    types: [
      { value: "peto", label: "Petos" },
      { value: "espaldera", label: "Espalderas" },
      { value: "rodillera", label: "Rodilleras" },
      { value: "codera", label: "Coderas" },
      { value: "airbag", label: "Airbag" },
    ],
    sizeScale: APPAREL_SIZES,
    measure: "pecho",
    active: true,
    order: 8,
  },
  {
    // Kits y piezas por modelo de moto: se venden en /recambios, no en el listado de ropa.
    slug: "recambios",
    name: "Recambios",
    singular: "recambio",
    thisOne: "este recambio",
    icon: "wrench",
    menuGroup: "recambios",
    seo: {
      title: "Recambios Rieju y Sherco por modelo | MOTOKASS Ávila",
      description: "Recambios y kits de mantenimiento para motos Rieju y Sherco. Elige tu modelo y te decimos qué necesita.",
    },
    h1: "Recambios Rieju y Sherco",
    subtitle: "Elige tu modelo y ve directo a lo que le vale.",
    intro: "Kits de mantenimiento y recambio original para las motos que vendemos y reparamos en nuestro taller.",
    types: [
      { value: "kit", label: "Kits de mantenimiento" },
      { value: "motor", label: "Motor" },
      { value: "transmision", label: "Transmisión" },
      { value: "frenos", label: "Frenos" },
      { value: "carroceria", label: "Plásticos y adhesivos" },
      { value: "ruedas", label: "Ruedas" },
      { value: "otros", label: "Otros" },
    ],
    sizeScale: [],
    measure: null,
    active: true,
    order: 20,
  },
];

/** Slug de la categoría de recambios: tiene su propia página (/recambios). */
export const SPARES_CATEGORY = "recambios";

/** Categorías de la tienda de equipamiento (sin recambios), en orden de menú. */
export function getActiveCategories(): EquipmentCategory[] {
  return EQUIPMENT_CATEGORIES.filter((c) => c.active && c.slug !== SPARES_CATEGORY).sort((a, b) => a.order - b.order);
}

const PANTS_NUMERIC = new Set(PANTS_SIZES);

/** Grupo de talla de un producto: una 38 de bota no es una 38 de pantalón. */
export function sizeGroupOf(category: string, size: string): SizeGroup {
  if (category === "botas") return "bota";
  if (category === "pantalones" && PANTS_NUMERIC.has(size)) return "pantalon";
  return "ropa";
}

export const SIZE_GROUPS: { key: SizeGroup; label: string; param: string }[] = [
  { key: "ropa", label: "Talla de ropa y casco", param: "talla" },
  { key: "pantalon", label: "Talla de pantalón", param: "pantalon" },
  { key: "bota", label: "Talla de bota", param: "bota" },
];

export function getCategory(slug: string): EquipmentCategory | undefined {
  return EQUIPMENT_CATEGORIES.find((c) => c.slug === slug && c.active);
}

/** Raíz de la tienda: listado de todas las categorías ("Todos"). */
export const SHOP_URL = "/equipamiento";

/** Los recambios se buscan por moto, en su propia página. */
export function categoryUrl(slug: string, type?: string): string {
  return `${slug === SPARES_CATEGORY ? "/recambios" : `${SHOP_URL}/${slug}`}${type ? `?tipo=${encodeURIComponent(type)}` : ""}`;
}

/** Tipos de todas las categorías activas (sin repetir) para el filtro "Tipo" de "Todos". */
export function getAllTypes(): FilterOption[] {
  const seen = new Map<string, FilterOption>();
  getActiveCategories().forEach((c) => c.types.forEach((t) => seen.has(t.value) || seen.set(t.value, t)));
  return [...seen.values()];
}

/** Escala de tallas combinada (ropa + calzado) para el listado "Todos". */
export const ALL_SIZES: string[] = [...new Set([...APPAREL_SIZES, ...HELMET_SIZES, ...BOOT_SIZES])];

export function productUrl(categorySlug: string, productSlug: string): string {
  return `/equipamiento/${categorySlug}/${productSlug}`;
}

/** Estructura del mega menú: por producto, por uso y accesos directos. */
export interface MegaMenuColumn {
  title: string;
  href: string;
  links: { label: string; href: string; icon?: string }[];
}

export function getMegaMenu(): MegaMenuColumn[] {
  const active = getActiveCategories();
  const half = Math.ceil(active.length / 2);
  const toLink = (c: EquipmentCategory) => ({ label: c.name, href: categoryUrl(c.slug), icon: c.icon });
  return [
    { title: "Por producto", href: SHOP_URL, links: active.slice(0, half).map(toLink) },
    { title: "", href: SHOP_URL, links: active.slice(half).map(toLink) },
    { title: "Por uso", href: SHOP_URL, links: EQUIPMENT_USES.map((u) => ({ label: u.name, href: useUrl(u.slug) })) },
    {
      title: "Te ayudamos",
      href: "/guia-de-tallas",
      links: [
        { label: "Guía de tallas", href: "/guia-de-tallas" },
        { label: "Todas las marcas", href: "/marcas" },
        { label: "Ofertas", href: "/ofertas" },
        { label: "Envíos y devoluciones", href: "/envios" },
      ],
    },
  ];
}
