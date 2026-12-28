/** Solicitud de cambio o devolución desde «Mi pedido» (solo servidor). */
import { z } from "astro/zod";
import type { EmailSender } from "../email/layout";
import type { AftersalesRepo, ReturnRequest } from "./aftersales-repo";
import { renderReturnForStore, renderReturnReceived } from "./aftersales-emails";
import type { ServiceResult } from "./checkout-service";
import type { EmailLinks } from "./order-emails";
import { DbError, type OrderRecord, type OrdersRepo } from "./orders-repo";
import { labelCostFor, returnWindow } from "./returns";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export const returnRequestSchema = z.object({
  kind: z.enum(["exchange", "refund", "problem"]),
  reason: z.enum(["small", "large", "unexpected", "damaged", "wrong_item", "defective", "other"], { errorMap: () => ({ message: "Dinos qué ha pasado." }) }),
  method: z.enum(["label", "own", "store"]),
  details: z.string().trim().max(1000, "El texto es demasiado largo.").optional().transform((v) => v || null),
  items: z
    .array(z.object({ orderItemId: z.string().uuid(), quantity: z.number().int().min(1).max(20), newVariantId: z.string().uuid().nullable() }))
    .min(1, "Elige al menos un artículo.")
    .max(20),
});
export type ReturnInput = z.infer<typeof returnRequestSchema>;

export interface ReturnDeps {
  orders: OrdersRepo;
  aftersales: AftersalesRepo;
  send: EmailSender;
  storeEmail: string;
  links: EmailLinks;
  config?: StoreConfig;
}

const messages = (days: number): Record<string, [number, string]> => ({
  order_not_found: [404, "No encontramos este pedido."],
  not_allowed: [409, "Este pedido todavía no se puede cambiar ni devolver. Escríbenos y lo miramos."],
  too_late: [409, `El plazo de ${days} días ya ha terminado. Si tienes un problema con el producto, escríbenos: la garantía sigue vigente.`],
  invalid_items: [400, "Revisa los artículos que has marcado."],
  already_requested: [409, "Ese artículo ya está en otra solicitud. Puedes ver su estado en tu pedido."],
  same_size: [400, "Elige una talla distinta de la que tienes."],
  size_unavailable: [409, "Esa talla se acaba de agotar. Elige otra o pide la devolución."],
});

export async function requestReturn(order: OrderRecord, input: ReturnInput, deps: ReturnDeps): Promise<ServiceResult<ReturnRequest>> {
  const { orders, aftersales, config = STORE_CONFIG } = deps;
  const days = config.returns?.days ?? 14;
  let id: string;
  try {
    ({ id } = await aftersales.createReturn({
      orderId: order.id, ...input,
      // La base de datos solo lo cobra cuando toca (primer cambio gratis, fallos nuestros…)
      labelCost: labelCostFor({ kind: "refund", reason: null, method: "label" }, true, config),
      maxDays: days,
      freeFirstExchange: config.returns?.firstSizeChangeFree ?? false,
    }));
  } catch (e) {
    const known = e instanceof DbError ? messages(days)[e.message] : undefined;
    if (known) return { ok: false, status: known[0], error: known[1] };
    throw e;
  }
  const request = (await aftersales.getReturn(id))!;

  // Si el pedido no ha salido, que nadie lo envíe sin mirarlo
  if (returnWindow(order, new Date(), config).beforeShipping) {
    const what = input.kind === "exchange" ? "cambiar la talla" : input.kind === "refund" ? "anularlo" : "avisar de un problema";
    await orders.flag(order.id, `El cliente quiere ${what} antes del envío (${request.number})`).catch(() => false);
  }
  // La solicitud ya está guardada: un fallo de correo no la pierde
  const results = await Promise.allSettled([
    deps.send({ to: request.customerEmail, ...renderReturnReceived(request, deps.links) }),
    deps.send({ to: deps.storeEmail, ...renderReturnForStore(request, deps.links) }),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("[devolución] email", request.number, (r.reason as Error)?.message);
  return { ok: true, data: request };
}
