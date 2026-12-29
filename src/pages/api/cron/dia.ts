/**
 * GET /api/cron/dia (cada mañana, vercel.json)
 * Emails que no pueden salir de madrugada: justificantes pendientes, avisos de
 * stock, petición de opinión, pedidos sin recoger y los recordatorios que pide
 * el cliente (carrito y próxima revisión).
 */
import type { APIRoute } from "astro";
import { askForReviews, remindCarts, remindServices, retryWithdrawalReceipts, runTasks, sendStockAlerts, warnOverduePickups } from "@/lib/commerce/daily-tasks";
import { getTaskDeps, isCron, json } from "@/lib/commerce/server";

export const GET: APIRoute = async ({ request }) => {
  if (!isCron(request)) return json({ error: "No autorizado" }, 401);
  const deps = await getTaskDeps(request);
  if (!deps) return json({ error: "Sin base de datos" }, 503);
  const { ok, results } = await runTasks({
    justificantes: () => retryWithdrawalReceipts(deps),
    avisosStock: () => sendStockAlerts(deps),
    opiniones: () => askForReviews(deps),
    sinRecoger: () => warnOverduePickups(deps),
    carritos: () => remindCarts(deps),
    revisiones: () => remindServices(deps),
  });
  return json(results, ok ? 200 : 500);
};
