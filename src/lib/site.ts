/**
 * Datos reales del negocio en un único sitio.
 * Todos proceden de la web actual (footer, Map, JSON-LD). No añadir datos
 * que no hayan sido confirmados por el cliente.
 */

export const SITE = {
  name: "MOTOKASS",
  /**
   * Nombre y apellidos (o razón social) del titular. PENDIENTE de que lo
   * confirme el negocio: mientras sea null no se pueden emitir facturas y el
   * panel lo muestra en «Listo para abrir».
   */
  legalName: null as string | null,
  /** NIF del titular (publicado en /aviso-legal). */
  taxId: "70811225K",
  /** Dirección única de la web: motokass.com (sin www) redirige aquí. */
  url: "https://www.motokass.com",
  email: "info@motokass.com",
  phone: "+34920254044",
  phoneDisplay: "920 25 40 44",
  address: {
    street: "C. de la Virgen María, 20",
    postalCode: "05003",
    city: "Ávila",
    region: "Ávila",
    country: "ES",
  },
  geo: { lat: 40.6525721, lng: -4.6851359 },
  brands: ["Rieju", "Sherco"] as const,
  social: {
    instagram: "https://www.instagram.com/moto_kass/",
    facebook: "https://www.facebook.com/p/MOTO-KASS-100063585579672/?locale=es_ES",
  },
  googleReviewsUrl:
    "https://www.google.com/maps/place/Moto+Kass/@40.6525761,-4.6877108,17z/data=!3m1!4b1!4m6!3m5!1s0xd40f313ac754745:0xcfeb50ee9c5664c1!8m2!3d40.6525721!4d-4.6851359!16s%2Fg%2F11kl1070yk",
  /** Horario de tienda (hora local). Lo usan el cálculo de entregas y el JSON-LD. */
  openingHours: [
    { days: [1, 2, 3, 4], opens: "10:00", closes: "13:45" },
    { days: [1, 2, 3, 4], opens: "15:30", closes: "19:00" },
    { days: [5], opens: "10:00", closes: "14:00" },
  ],
  scheduleShort: "L–J 10:00–13:45 y 15:30–19:00 · V 10:00–14:00",
  schedule: [
    { days: "Lunes a jueves", hours: "10:00–13:45 · 15:30–19:00" },
    { days: "Viernes", hours: "10:00–14:00" },
    { days: "Sábado y domingo", hours: "Cerrado" },
  ],
} as const;

/**
 * Blog oculto temporalmente: sin enlaces (menú, footer, home), fuera del
 * buscador y del sitemap, y /blog responde 404. Poner a true para reactivarlo.
 */
export const BLOG_ENABLED = false;

/**
 * Comparador de motos oculto temporalmente: sin enlaces (menú, footer), fuera
 * del sitemap, y /comparar responde 404. Poner a true para reactivarlo.
 */
export const COMPARE_ENABLED = false;

/** URL absoluta de una ruta de la web (canonical, sitemap, emails). */
export function absoluteUrl(path: string): string {
  return new URL(path, SITE.url).toString();
}

export const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${SITE.geo.lat},${SITE.geo.lng}`;

/** Número WhatsApp (solo servidor: WHATSAPP_NUMBER no es PUBLIC_). */
export function getWhatsappNumber(): string {
  return import.meta.env.WHATSAPP_NUMBER ?? "34600000000";
}

export function whatsappUrl(message = "Hola, me gustaría información sobre "): string {
  return `https://wa.me/${getWhatsappNumber()}?text=${encodeURIComponent(message)}`;
}
