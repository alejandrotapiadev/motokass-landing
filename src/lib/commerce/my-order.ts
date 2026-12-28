/** El pedido que el cliente tiene abierto en «Mi pedido» (solo servidor). */
import type { AstroCookies } from "astro";
import type { ReturnRequest } from "./aftersales-repo";
import { currentOrder, ORDER_PAGES } from "./order-access";
import { isMissingInDb, type OrderEvent, type OrderRecord } from "./orders-repo";
import { getAftersalesRepo, getOrdersRepo } from "./server";

export interface MyOrder {
  order: OrderRecord;
  returns: ReturnRequest[];
  events: OrderEvent[];
}

/** Sin la migración de posventa el seguimiento funciona igual, solo que sin solicitudes. */
const optional = <T>(p: Promise<T[]>): Promise<T[]> =>
  p.catch((e) => {
    if (isMissingInDb(e)) return [];
    throw e;
  });

export async function loadMyOrder(cookies: AstroCookies): Promise<MyOrder | null> {
  const id = currentOrder(cookies);
  if (!id) return null;
  const [orders, aftersales] = await Promise.all([getOrdersRepo(), getAftersalesRepo()]);
  const [order, returns, events] = await Promise.all([orders.getOrder(id), optional(aftersales.listByOrder(id)), optional(orders.getEvents(id))]);
  return order && { order, returns, events };
}

export type OrderPage = (typeof ORDER_PAGES)[number];

/** Subpágina pedida en `?ir=`; cualquier otra cosa se ignora (no redirige fuera). */
export const orderPage = (value: string | null | undefined): OrderPage | null => ORDER_PAGES.find((p) => p === value) ?? null;
export const orderPath = (page: OrderPage | null): string => (page ? `/mi-pedido/${page}` : "/mi-pedido");
