/** «Listo para abrir»: qué falta para vender online (solo servidor). Nunca enseña claves. */
import { getSizeGuides } from "../catalog/size-guides-repo";
import { aiReady } from "../ai/model";
import { invoicesReady } from "../commerce/invoices";
import type { Dashboard } from "../commerce/orders-repo";
import { paymentBlock } from "../commerce/readiness";
import { STORE_CONFIG } from "../commerce/store-config";
import { optionalRpc } from "../db";
import { SITE } from "../site";
import { plural } from "./format";

export interface Check {
  ok: boolean;
  label: string;
  /** Qué hay que hacer si falta. */
  todo: string;
  /** Se puede abrir sin ello. */
  optional?: boolean;
}

export interface CheckGroup {
  title: string;
  checks: Check[];
}

const env = import.meta.env;
const has = (...values: unknown[]) => values.every((v) => Boolean(v));
/** Con cuántos productos merece la pena abrir (plan de tienda 2027). */
const MIN_PRODUCTS = 30;

export async function setupChecks(dashboard: Dashboard | null): Promise<CheckGroup[]> {
  const [catalog, orders, second, guides] = await Promise.all([
    optionalRpc("admin_list_products", { p_filter: "all", p_query: null, p_limit: 1, p_offset: 0 }),
    optionalRpc("admin_list_orders", { p_filter: "to_ship", p_limit: 1, p_offset: 0 }),
    optionalRpc("list_motorcycle_listings"),
    getSizeGuides(),
  ]);
  const { legalTermsReviewed, onlinePaymentEnabled, invoices } = STORE_CONFIG;
  const stripeKey = has(env.STRIPE_SECRET_KEY);
  const blocked = stripeKey ? paymentBlock() : null;
  const live = dashboard?.products_live ?? 0;
  const real = guides.filter((g) => !g.id.startsWith("mock-")).length;
  return [
    {
      title: "Base de datos",
      checks: [
        { ok: Boolean(orders), label: "Pedidos", todo: "Aplica en Supabase las migraciones 20260929_orders.sql y 20261210_venta_online.sql." },
        { ok: Boolean(catalog), label: "Catálogo 2027", todo: "Aplica la migración 20261228_catalogo_2027.sql." },
        { ok: Boolean(dashboard), label: "Posventa 2027", todo: "Aplica la migración 20261229_posventa_2027.sql, después de la del catálogo." },
        { ok: Boolean(second), label: "Segunda etapa 2027", todo: "Aplica la migración 20261230_segunda_etapa.sql, la última." },
      ],
    },
    {
      title: "Datos legales",
      checks: [
        { ok: Boolean(SITE.legalName), label: "Nombre completo del titular", todo: "Hace falta en el aviso legal, el contrato y las facturas (SITE.legalName)." },
        { ok: Boolean(invoices.vatRegime), label: "Régimen de IVA", todo: "Pregunta a tu gestoría si vas en régimen general o con recargo de equivalencia (invoices.vatRegime)." },
        { ok: invoicesReady(), label: "Facturas automáticas", todo: "Se activan solas con los dos datos de arriba." },
        { ok: legalTermsReviewed, label: "Condiciones de venta revisadas", todo: "Que las lea un abogado antes de cobrar (legalTermsReviewed)." },
      ],
    },
    {
      title: "Cobros",
      checks: [
        { ok: stripeKey && !blocked, label: "Clave de Stripe", todo: blocked ?? "Verifica la cuenta de Stripe y pon la clave real en Vercel, solo en Production (STRIPE_SECRET_KEY)." },
        { ok: has(env.STRIPE_WEBHOOK_SECRET), label: "Avisos de Stripe", todo: `Crea en Stripe el webhook a ${SITE.url}/api/webhooks/stripe y guarda su secreto (STRIPE_WEBHOOK_SECRET).` },
        { ok: onlinePaymentEnabled, label: "Interruptor de pago online", todo: "Es lo último: onlinePaymentEnabled en store-config.ts. Mientras tanto, los pedidos llegan por WhatsApp." },
      ],
    },
    {
      title: "Catálogo",
      checks: [
        { ok: live >= MIN_PRODUCTS, label: `${plural(live, "producto publicado", "productos publicados")}`, todo: `Para abrir, mejor con ${MIN_PRODUCTS} o más.` },
        { ok: real > 0, label: `${plural(real, "guía de tallas", "guías de tallas")}`, todo: "Una por marca, con la tabla oficial del fabricante. Sin ellas no se puede calcular la talla." },
      ],
    },
    {
      title: "Avisos",
      checks: [
        { ok: has(env.RESEND_API_KEY, env.RESEND_FROM), label: "Envío de emails", todo: "Falta la clave de Resend (RESEND_API_KEY y RESEND_FROM)." },
        { ok: has(env.STORE_ORDERS_EMAIL || env.TALLER_EMAIL), label: "Buzón de la tienda", todo: "Di a qué correo llegan los pedidos (STORE_ORDERS_EMAIL)." },
        { ok: has(env.WHATSAPP_NUMBER), label: "WhatsApp", todo: "Falta el número (WHATSAPP_NUMBER)." },
        { ok: aiReady(), label: "Asistente de la web", todo: "Sin GROQ_API_KEY el chat manda a WhatsApp.", optional: true },
        { ok: has(env.CRON_SECRET), label: "Tareas diarias", todo: "Sin CRON_SECRET no salen los avisos de stock ni se repasan los cobros." },
        { ok: has(env.ORDER_LINK_SECRET), label: "Firma propia de los enlaces de pedido", todo: "Conviene poner ORDER_LINK_SECRET antes de abrir: si cambia, los enlaces ya enviados dejan de abrir el pedido.", optional: true },
      ],
    },
    {
      title: "Medición",
      checks: [
        { ok: has(env.PUBLIC_GA4_ID), label: "Google Analytics", todo: "Crea la propiedad GA4 y pon su identificador (PUBLIC_GA4_ID).", optional: true },
        { ok: has(env.GA4_API_SECRET), label: "Compras medidas desde el servidor", todo: "Crea un secreto de Measurement Protocol (GA4_API_SECRET).", optional: true },
      ],
    },
  ];
}
