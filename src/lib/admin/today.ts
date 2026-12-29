/** Lo que hay que hacer hoy en la tienda, de lo más urgente a lo que puede esperar. */
import { cutoffFor, madridClock } from "../commerce/delivery";
import type { Dashboard } from "../commerce/orders-repo";
import { STORE_CONFIG, type StoreConfig } from "../commerce/store-config";
import { plural } from "./format";

export interface Task {
  title: string;
  detail: string;
  href: string;
  action: string;
  urgent: boolean;
}

export function todayTasks(d: Dashboard, appointments: number, config: StoreConfig = STORE_CONFIG): Task[] {
  const tasks: Task[] = [];
  const add = (n: number, [one, many]: [string, string], detail: string, href: string, action: string, urgent = false) => {
    if (n > 0) tasks.push({ title: plural(n, one, many), detail, href, action, urgent });
  };
  add(d.attention, ["pedido que revisar", "pedidos que revisar"], "Algo no cuadra. Míralo antes de enviar nada.", "/admin/pedidos?filtro=attention", "Revisar", true);
  add(d.withdrawals_open, ["cliente ha desistido", "clientes han desistido"], "Hay 14 días como máximo para devolver el dinero.", "/admin/devoluciones", "Ver", true);
  add(d.to_prepare, ["pedido por preparar", "pedidos por preparar"], "Comprobar, embalar y poner la etiqueta.", "/admin/pedidos", "Preparar");
  add(d.returns_open - d.withdrawals_open, ["cambio o devolución", "cambios o devoluciones"], "Manda la etiqueta o revisa lo que ha llegado.", "/admin/devoluciones", "Ver");
  add(appointments, ["cita por confirmar", "citas por confirmar"], "El cliente espera que le digas si le viene bien.", "/admin/citas", "Confirmar");
  add(d.pickup_overdue, ["pedido sin recoger", "pedidos sin recoger"], `Llevan más de ${config.pickup.holdDays} días esperando. Llama al cliente.`, "/admin/pedidos?filtro=pickup", "Ver");
  add(d.reviews_pending, ["opinión por leer", "opiniones por leer"], "Se publican todas, también las malas.", "/admin/opiniones", "Leer");
  add(d.low_stock, ["producto con pocas unidades", "productos con pocas unidades"], "Mira si toca pedir al proveedor.", "/admin/productos?filtro=low", "Ver");
  return tasks;
}

/** «Lo que se pague antes de las 13:00 sale hoy», según la hora y el día. */
export function cutoffText(now: Date = new Date(), config: StoreConfig = STORE_CONFIG): string {
  const { day, minutes } = madridClock(now);
  const cutoff = cutoffFor(day, config);
  if (!cutoff) return "Hoy no salen envíos.";
  const [h, m] = cutoff.split(":").map(Number);
  return minutes < h * 60 + m ? `Lo que se pague antes de las ${cutoff} sale hoy.` : `Corte de las ${cutoff} pasado: lo que entre ahora sale el siguiente día laborable.`;
}
