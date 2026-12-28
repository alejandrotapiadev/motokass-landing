/**
 * Equipamiento por uso: «¿Por dónde ruedas?».
 *
 * Cada uso mezcla categorías (casco, botas, guantes…) en una sola página,
 * /equipamiento/enduro. Un producto pertenece a un uso si:
 *   1. lo tiene marcado en `uses` (panel de productos), o
 *   2. no tiene ninguno marcado y su tipo lo deja claro (off-road → enduro).
 */
import type { EquipmentProduct } from "./types";

export type EquipmentUseSlug = "enduro" | "trial" | "trail-carretera" | "primera-moto" | "infantil";

export interface EquipmentUse {
  slug: EquipmentUseSlug;
  name: string;
  /** Nombre corto para chips y menú móvil. */
  short: string;
  /** Frase de la tarjeta «¿Por dónde ruedas?». */
  tagline: string;
  h1: string;
  intro: string;
  seo: { title: string; description: string };
  /** Tipos de producto que pertenecen a este uso sin marcarlo a mano. */
  types: string[];
}

export const EQUIPMENT_USES: EquipmentUse[] = [
  {
    slug: "enduro",
    name: "Enduro y motocross",
    short: "Enduro y MX",
    tagline: "Casco, gafas, botas y protecciones",
    h1: "Equipamiento de enduro y motocross",
    intro: "Ropa y protección para salir al monte: casco con visera, gafas, botas altas, guantes, camiseta, pantalón y petos.",
    seo: {
      title: "Equipamiento de enduro y motocross | Cascos, botas y protecciones | MOTOKASS",
      description: "Cascos off-road, gafas, botas, guantes, pantalones y protecciones de enduro y motocross. Envío a Península o recogida gratis en Ávila.",
    },
    types: ["off-road", "enduro", "motocross"],
  },
  {
    slug: "trial",
    name: "Trial",
    short: "Trial",
    tagline: "Casco ligero, botas y pantalón",
    h1: "Equipamiento de trial",
    intro: "Casco ligero y ventilado, botas flexibles y ropa que deja moverse sobre la moto.",
    seo: {
      title: "Equipamiento de trial | Cascos, botas y ropa | MOTOKASS",
      description: "Cascos, botas, guantes y ropa de trial. Pruébatelos en nuestra tienda de Ávila o recíbelos en casa.",
    },
    types: ["trial"],
  },
  {
    slug: "trail-carretera",
    name: "Trail y carretera",
    short: "Trail y carretera",
    tagline: "Chaquetas, guantes homologados y botas",
    h1: "Equipamiento para trail y carretera",
    intro: "Casco integral o modular, chaqueta y pantalón con protecciones, guantes homologados y botas para viajar con cualquier tiempo.",
    seo: {
      title: "Equipamiento de moto para trail y carretera | MOTOKASS",
      description: "Cascos integrales y modulares, chaquetas, pantalones, guantes homologados y botas para trail y carretera. Envío a Península o recogida en Ávila.",
    },
    types: ["integral", "modular", "adventure", "touring", "racing", "textil", "cuero"],
  },
  {
    slug: "primera-moto",
    name: "Primera moto · 50 y 125",
    short: "Primera moto",
    tagline: "Lo obligatorio y lo recomendable",
    h1: "Equipamiento para tu primera moto",
    intro: "Lo que necesitas para empezar con una 50 o una 125: casco homologado de tu talla, guantes, chaqueta con protecciones y calzado que sujete el tobillo.",
    seo: {
      title: "Equipamiento para tu primera moto de 50 o 125 | MOTOKASS",
      description: "Casco, guantes, chaqueta y botas para empezar con una moto de 50 o 125 cc. Te ayudamos a elegir talla en Ávila o por WhatsApp.",
    },
    types: ["jet", "urbano", "urbana"],
  },
  {
    slug: "infantil",
    name: "Infantil",
    short: "Infantil",
    tagline: "Tallas para los que empiezan",
    h1: "Equipamiento de moto infantil",
    intro: "Cascos, guantes, botas y protecciones en tallas de niño y niña.",
    seo: {
      title: "Equipamiento de moto infantil | Cascos, botas y protecciones | MOTOKASS",
      description: "Cascos, guantes, botas y protecciones de moto para niños y niñas. Pruébalos en nuestra tienda de Ávila.",
    },
    types: [],
  },
];

export function getUse(slug: string): EquipmentUse | undefined {
  return EQUIPMENT_USES.find((u) => u.slug === slug);
}

export function useUrl(slug: string): string {
  return `/equipamiento/${slug}`;
}

/** Usos de un producto: los marcados a mano o, si no hay, los que indica su tipo. */
export function productUses(p: Pick<EquipmentProduct, "uses" | "type" | "gender">): EquipmentUseSlug[] {
  if (p.uses.length) return p.uses;
  const out: EquipmentUseSlug[] = [];
  if (p.gender === "infantil") out.push("infantil");
  for (const u of EQUIPMENT_USES) if (p.type && u.types.includes(p.type)) out.push(u.slug);
  return [...new Set(out)];
}

export function isUseSlug(v: string): v is EquipmentUseSlug {
  return EQUIPMENT_USES.some((u) => u.slug === v);
}
