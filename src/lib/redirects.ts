/**
 * Direcciones antiguas de la web → dirección actual.
 *
 * Las rutas con mayúsculas (/CitaPrevia, /Ofertas) están enlazadas desde
 * Google, redes y emails ya enviados: siguen funcionando con un 301 y
 * conservan sus parámetros (?motivo=…, ?fecha=…).
 */
const MOVED: Record<string, string> = {
  "/citaprevia": "/cita-previa",
  "/ayuda/envios": "/envios",
  "/ayuda/devoluciones": "/envios#devoluciones",
  "/ayuda/tallas": "/guia-de-tallas",
  "/equipamiento/recambios": "/recambios",
};

/** Rutas que solo existen en minúscula. */
const LOWERCASE_ONLY = new Set(["/ofertas", "/cita-previa", "/catalogo", "/equipamiento", "/taller", "/contacto", "/faq", "/carrito", "/recambios", "/envios", "/desistir", "/mi-pedido"]);

/** Devuelve la ruta nueva (con query) o null si no hay que redirigir. */
export function legacyRedirect(url: URL): string | null {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const lower = path.toLowerCase();
  const moved = MOVED[lower];
  if (moved) {
    const [base, hash] = moved.split("#");
    return `${base}${url.search}${hash ? `#${hash}` : ""}`;
  }
  if (path !== lower && LOWERCASE_ONLY.has(lower)) return `${lower}${url.search}`;
  return null;
}
