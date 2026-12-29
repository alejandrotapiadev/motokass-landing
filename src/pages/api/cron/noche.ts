/**
 * GET /api/cron/noche (cada noche, vercel.json)
 * Compara los cobros de Stripe con los pedidos, libera las reservas de stock
 * vencidas, recalcula los más vendidos y borra datos que ya no hacen falta.
 */
import type { APIRoute } from "astro";
import { reconcile, runTasks } from "@/lib/commerce/daily-tasks";
import { getOrdersRepo, getPaymentGateway, getSiteUrl, getWebhookDeps, isCron, isOnlineCheckoutReady, json } from "@/lib/commerce/server";
import { getRpc } from "@/lib/db";

export const GET: APIRoute = async ({ request }) => {
  if (!isCron(request)) return json({ error: "No autorizado" }, 401);
  const rpc = await getRpc();
  if (!rpc) return json({ error: "Sin base de datos" }, 503);
  const { ok, results } = await runTasks({
    ...(isOnlineCheckoutReady() && { conciliacion: async () => reconcile(getPaymentGateway(), await getWebhookDeps(getSiteUrl(request))) }),
    reservas: async () => (await getOrdersRepo()).releaseExpiredReservations(),
    masVendidos: () => rpc("refresh_units_sold", { p_days: 90 }),
    limpieza: () => rpc("purge_catalog_data", {}),
    datosPersonales: () => rpc("purge_personal_data", {}),
  });
  return json(results, ok ? 200 : 500);
};
