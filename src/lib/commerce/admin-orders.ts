/**
 * Lógica del panel /admin/pedidos (sin dependencias de servidor, testeable).
 * Las transiciones reflejan orders_guard() y admin_update_order_fulfillment()
 * en supabase/migrations; la base de datos tiene la última palabra.
 */
import { ADMIN_ORDER_FILTERS, type AdminOrderFilter, type FulfillmentResult, type FulfillmentStatus, type OrderRecord } from "./orders-repo";

export const FILTER_LABELS: Record<AdminOrderFilter, string> = {
  to_ship: "Por preparar",
  attention: "Revisar",
  transit: "En camino",
  pickup: "Para recoger",
  shipped: "Enviados / para recoger",
  done: "Entregados",
  pending: "Pendientes de pago",
  all: "Todos",
};

export const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
  unfulfilled: "Sin preparar",
  preparing: "Preparando",
  shipped: "Enviado",
  ready_for_pickup: "Listo para recoger",
  delivered: "Entregado",
};

export const ORDER_STATUS_LABELS: Record<OrderRecord["status"], string> = {
  pending: "Pendiente de pago",
  paid: "Pagado",
  completed: "Completado",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
};

export const FULFILLMENT_ERRORS: Record<Extract<FulfillmentResult, { ok: false }>["error"], string> = {
  not_found: "No se encontró el pedido.",
  invalid_status: "Estado no válido.",
  not_paid: "Solo se pueden preparar pedidos pagados.",
  pickup_order: "Es un pedido de recogida en tienda: usa «Listo para recoger».",
  shipping_order: "Es un pedido con envío: usa «Enviado».",
  invalid_tracking_url: "El enlace de seguimiento debe empezar por https://",
  invalid_transition: "Ese cambio de estado no está permitido.",
};

/** Siguientes estados que el panel ofrece como botones para un pedido. */
export function nextFulfillmentSteps(o: Pick<OrderRecord, "status" | "paymentStatus" | "fulfillmentStatus" | "deliveryMethod">): FulfillmentStatus[] {
  const paid = (o.status === "paid" || o.status === "completed") && (o.paymentStatus === "paid" || o.paymentStatus === "partially_refunded");
  if (!paid) return [];
  const out: FulfillmentStatus = o.deliveryMethod === "pickup" ? "ready_for_pickup" : "shipped";
  switch (o.fulfillmentStatus) {
    case "unfulfilled":
      return ["preparing", out];
    case "preparing":
      return [out];
    case "shipped":
    case "ready_for_pickup":
      return ["delivered"];
    default:
      return [];
  }
}

export function parseFilter(value: string | null): AdminOrderFilter {
  return ADMIN_ORDER_FILTERS.includes(value as AdminOrderFilter) ? (value as AdminOrderFilter) : "to_ship";
}
