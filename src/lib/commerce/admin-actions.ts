/**
 * Lo que hace el panel con pedidos y solicitudes (solo servidor).
 *
 * Primero se guarda y después se avisa: si el email falla, el cambio no se
 * pierde y se puede volver a mandar. Un doble clic no devuelve dinero, ni
 * repone stock, ni avisa dos veces.
 */
import { formatPrice } from "../catalog/types";
import type { EmailAttachment } from "../email/layout";
import { parseMoney } from "../admin/format";
import { invoicePdf } from "../pdf/invoice-pdf";
import { SITE } from "../site";
import { packageInfo, packedText, packingList, toPrepare, FULFILLMENT_ERRORS } from "./admin-orders";
import { renderReturnUpdate } from "./aftersales-emails";
import type { Inspection, Invoice, ReturnRequest } from "./aftersales-repo";
import { afterRefund } from "./after-payment";
import { addressSchema, billingSchema, phoneSchema } from "./checkout-schema";
import { sendStockAlerts, type TaskDeps } from "./daily-tasks";
import { invoicesReady, issueOrderInvoice } from "./invoices";
import { renderFulfillmentEmail, renderInvoiceEmail, renderRefundEmail } from "./order-emails";
import { DbError, isMissingInDb, type OrderRecord, type PackageType } from "./orders-repo";
import { STORE_CONFIG, type StoreConfig } from "./store-config";
import type { PaymentGateway } from "./stripe-checkout";

export interface AdminDeps extends TaskDeps {
  gateway: PaymentGateway | null;
  config?: StoreConfig;
  legalName?: string | null;
}

export interface ActionResult {
  ok: boolean;
  text: string;
}

const done = (text: string): ActionResult => ({ ok: true, text });
const fail = (text: string): ActionResult => ({ ok: false, text });
const cents = (n: number) => Math.round(n * 100);
const EMAIL_FAILED = "Guardado, pero el email no ha salido. Usa «Volver a mandar el email» dentro de un rato.";

/** Texto de un campo, o null si está vacío. */
function field(form: FormData, name: string, max = 200): string | null {
  const v = form.get(name);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}
const checked = (form: FormData, name: string) => form.get(name) === "on";
const tracking = (form: FormData) => ({ carrier: field(form, "transportista", 60), trackingNumber: field(form, "seguimiento", 80), trackingUrl: field(form, "enlace", 500) });
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "el cliente";

/** Avisa sin que un fallo de correo tumbe lo ya guardado. */
async function tryEmail(what: string, send: () => Promise<unknown>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (e) {
    console.error("[panel] email", what, (e as Error).message);
    return false;
  }
}

/* ─────────────── Pedidos ─────────────── */

export async function orderAction(id: string, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const order = await deps.orders.getOrder(id);
  if (!order) return fail("No se encontró el pedido.");
  switch (field(form, "accion")) {
    case "comprobado":
      return (await deps.orders.prepare(id, "checked")) ? done("Artículos comprobados. Ahora, a la caja.") : fail("Este pedido ya no está en preparación.");
    case "embalado": {
      const pack = packageInfo(field(form, "caja") as PackageType | null);
      if (!pack) return fail("Elige en qué lo has embalado.");
      return (await deps.orders.prepare(id, "packed", pack.id)) ? done(`${packedText(pack.id)}.`) : fail("Este pedido ya no está en preparación.");
    }
    case "enviar":
      return ship(order, form, deps);
    case "entregado": {
      const r = await deps.orders.updateFulfillment(id, { status: "delivered" });
      return r.ok ? done(`Pedido ${order.orderNumber} entregado.`) : fail(FULFILLMENT_ERRORS[r.error]);
    }
    case "reenviar":
      return (await notifyFulfillment(id, deps)) ? done(`Email enviado a ${order.customerEmail}.`) : fail("El email no ha salido. Prueba dentro de un rato.");
    case "reembolsar":
      return refundOrder(order, form, deps);
    case "factura":
      return invoiceOrder(order, form, deps);
    case "nota":
      await deps.orders.setNote(id, field(form, "nota", 1000) ?? "");
      return done("Nota guardada.");
    case "revisado":
      await deps.orders.resolveAttention(id);
      return done("Marcado como revisado.");
    case "direccion":
      return changeAddress(order, form, deps);
    default:
      return fail("Acción no válida.");
  }
}

async function notifyFulfillment(orderId: string, deps: AdminDeps): Promise<boolean> {
  const order = await deps.orders.getOrder(orderId);
  const email = order && renderFulfillmentEmail(order, deps.links);
  if (!order || !email) return false;
  if (!(await tryEmail(order.orderNumber, () => deps.send({ to: order.customerEmail, ...email })))) return false;
  await deps.orders.logEvent(orderId, "fulfillment_email_sent", { status: order.fulfillmentStatus });
  return true;
}

/** Quita la marca de «revisar» si solo hablaba de esa solicitud. */
async function clearAttention(orderId: string, returnNumber: string, deps: AdminDeps): Promise<void> {
  const order = await deps.orders.getOrder(orderId);
  const reasons = (order?.attentionReason ?? "").split("; ").filter(Boolean);
  if (order?.requiresAttention && reasons.length && reasons.every((r) => r.includes(returnNumber))) await deps.orders.resolveAttention(orderId);
}

/** «Enviado» o «listo para recoger». Después de enviado, corrige el seguimiento. */
async function ship(order: OrderRecord, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const pickup = order.deliveryMethod === "pickup";
  const first = toPrepare(order);
  const data = tracking(form);
  const returns = first ? await deps.aftersales.listByOrder(order.id) : [];
  if (first) {
    const { blocked } = packingList(order, returns);
    if (blocked) return fail(`No lo mandes todavía: el cliente quiere ${blocked.kind === "withdrawal" ? "desistir" : "devolverlo"} (${blocked.number}). Resuélvelo primero.`);
    if (!order.checkedAt) return fail("Comprueba antes los artículos: es lo que evita mandar una talla que no es.");
    if (!pickup && !data.carrier) return fail("Escribe qué transportista lo lleva.");
  }
  const r = await deps.orders.updateFulfillment(order.id, { status: first ? (pickup ? "ready_for_pickup" : "shipped") : order.fulfillmentStatus, ...data });
  if (!r.ok) return fail(FULFILLMENT_ERRORS[r.error]);
  if (!r.changed) return done("No había nada que cambiar.");
  if (first) {
    // La talla nueva sale en la caja y la que ya no va vuelve a estar a la venta
    for (const x of returns.filter((x) => x.kind === "exchange" && x.method === "before_shipping" && x.status === "requested")) {
      await deps.aftersales.updateReturn(x.id, "completed", { restock: true });
      await clearAttention(order.id, x.number, deps);
    }
  } else if (!checked(form, "avisar")) {
    return done("Datos de envío guardados.");
  }
  const saved = first ? (pickup ? "Listo para recoger." : "Pedido enviado.") : "Datos de envío guardados.";
  return (await notifyFulfillment(order.id, deps)) ? done(`${saved} Hemos avisado a ${firstName(order.customerName)} por email.`) : fail(EMAIL_FAILED);
}

async function changeAddress(order: OrderRecord, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const address = addressSchema.safeParse({
    line1: field(form, "line1") ?? "", line2: field(form, "line2") ?? undefined, city: field(form, "city") ?? "",
    postalCode: field(form, "postalCode") ?? "", province: field(form, "province") ?? "", country: order.shippingAddress?.country ?? "ES",
  });
  const phone = phoneSchema.safeParse(field(form, "phone") ?? "");
  if (!address.success) return fail(address.error.issues[0].message);
  if (!phone.success) return fail(phone.error.issues[0].message);
  return (await deps.orders.updateAddress(order.id, address.data, phone.data, true)) ? done("Dirección cambiada.") : fail("Ya no se puede cambiar: el pedido ha salido.");
}

/* ── Dinero ── */

const invoiceFile = async (invoice: Invoice, orderNumber: string): Promise<EmailAttachment> => ({ filename: `factura-${invoice.number}.pdf`, content: await invoicePdf(invoice, orderNumber) });

/** Devuelve en Stripe y lo apunta en el pedido con su rectificativa. */
async function refund(order: OrderRecord, amount: number, key: string, deps: AdminDeps): Promise<{ id: string; invoice: Invoice | null } | string> {
  let result;
  try {
    result = await deps.gateway!.refund(order.stripePaymentIntentId!, cents(amount), key);
  } catch (e) {
    const { code, message } = e as Error & { code?: string };
    console.error("[panel] reembolso", order.orderNumber, message);
    return code === "idempotency_key_in_use" || /idempoten/i.test(message)
      ? "Ya hay una devolución en marcha con otro importe. Comprueba el pedido en Stripe antes de repetirla."
      : `Stripe no ha hecho la devolución (${code ?? message}). No se ha cambiado nada.`;
  }
  await deps.orders.recordRefund(order.stripePaymentIntentId!, result.refundedCents);
  const invoice = await afterRefund(order.id, result.refundedCents, deps.aftersales, deps.config).catch((e: Error) => {
    if (!isMissingInDb(e)) console.error("[panel] rectificativa", order.orderNumber, e.message);
    return null;
  });
  return { id: result.id, invoice };
}

const leftOf = (o: OrderRecord) => Math.max(0, cents(o.total) - cents(o.amountRefunded)) / 100;
export const canRefund = (o: OrderRecord, gateway: PaymentGateway | null): boolean => Boolean(gateway && o.stripePaymentIntentId && ["paid", "partially_refunded"].includes(o.paymentStatus) && leftOf(o) > 0);

/** Importe escrito en el panel, o el motivo por el que no vale. */
function readAmount(form: FormData, order: OrderRecord): number | string {
  const amount = parseMoney(field(form, "importe"));
  const left = leftOf(order);
  if (amount == null || amount <= 0 || amount > left) return `Escribe un importe entre 0,01 € y ${formatPrice(left)}.`;
  // Con otra pestaña abierta se podría devolver lo mismo dos veces
  if (Number(form.get("devuelto") ?? 0) !== cents(order.amountRefunded)) return "Se ha devuelto dinero de este pedido mientras tenías la página abierta. Repasa el importe.";
  return amount;
}

async function refundOrder(order: OrderRecord, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  if (!canRefund(order, deps.gateway)) return fail("Este pedido no tiene un cobro de Stripe que devolver.");
  const returns = await deps.aftersales.listByOrder(order.id);
  const { blocked } = packingList(order, returns);
  if (blocked) return fail(`El cliente ya lo ha pedido (${blocked.number}): devuélvelo desde ahí y se cierra solo.`);
  const amount = readAmount(form, order);
  if (typeof amount === "string") return fail(amount);
  const r = await refund(order, amount, `refund_${order.id}_${cents(order.amountRefunded)}_${cents(amount)}`, deps);
  if (typeof r === "string") return fail(r);

  const cancels = toPrepare(order) && amount === leftOf(order);
  let extra = "";
  if (cancels) {
    for (const x of returns.filter((x) => x.status === "requested" && x.kind !== "withdrawal")) await deps.aftersales.updateReturn(x.id, "cancelled");
    if (checked(form, "reponer") && (await deps.orders.claimNotice(order.id, "restocked"))) {
      await restock(order, deps);
      extra = " Los artículos vuelven a estar a la venta.";
    }
  }
  const reason = field(form, "motivo", 300);
  const sent = await tryEmail(order.orderNumber, async () => deps.send({
    to: order.customerEmail, ...renderRefundEmail(order, amount, deps.links, { reason, invoice: Boolean(r.invoice) }),
    ...(r.invoice && { attachments: [await invoiceFile(r.invoice, order.orderNumber)] }),
  }));
  if (sent) await deps.orders.logEvent(order.id, "refund_email_sent", { amount });
  return done(`Devueltos ${formatPrice(amount)}.${extra}${sent ? ` Hemos avisado a ${firstName(order.customerName)}.` : " El email al cliente no ha salido: escríbele tú."}`);
}

/** Las unidades de un pedido anulado vuelven a venderse. */
async function restock(order: OrderRecord, deps: AdminDeps): Promise<void> {
  for (const i of order.items) {
    if (!i.productId) continue;
    try {
      await deps.rpc("admin_adjust_stock", { p_product_id: i.productId, p_variant_id: i.variantId, p_delta: i.quantity, p_reason: "devolucion", p_note: order.orderNumber });
    } catch (e) {
      // La talla ya no existe en la ficha: no hay dónde reponerla
      console.warn("[panel] reponer", order.orderNumber, (e as Error).message);
    }
  }
  await deps.orders.logEvent(order.id, "restocked");
  await alertWaiting(deps);
}

/** «Ya vuelve a haber tu talla», sin hacer esperar a quien está en el panel si algo falla. */
export async function alertWaiting(deps: TaskDeps, limit = 5): Promise<void> {
  await sendStockAlerts(deps, limit).catch((e: Error) => console.error("[panel] avisos de stock", e.message));
}

async function invoiceOrder(order: OrderRecord, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const { config = STORE_CONFIG, legalName = SITE.legalName } = deps;
  if (!invoicesReady(config, legalName)) return fail("Todavía no se pueden emitir facturas: faltan el nombre del titular y el régimen de IVA (míralo en Ajustes).");
  if (!order.paidAt) return fail("El pedido no está pagado.");
  let billing = order.billing;
  if (checked(form, "completa")) {
    const parsed = billingSchema.safeParse({
      name: field(form, "name") ?? "", taxId: field(form, "taxId") ?? "", line1: field(form, "line1") ?? "",
      city: field(form, "city") ?? "", postalCode: field(form, "postalCode") ?? "", province: field(form, "province") ?? "", country: "ES",
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    billing = parsed.data;
  }
  const invoice = await issueOrderInvoice(order, deps.aftersales, { config, legalName, billing });
  if (!invoice) return fail(`Pasa de ${formatPrice(config.invoices.simplifiedMax)}: la factura necesita los datos fiscales del cliente.`);
  if (order.amountRefunded > 0) await afterRefund(order.id, cents(order.amountRefunded), deps.aftersales, config);
  if (!checked(form, "enviar")) return done(`Factura ${invoice.number} lista.`);
  const sent = await tryEmail(order.orderNumber, async () => deps.send({ to: order.customerEmail, ...renderInvoiceEmail(order, invoice.number, deps.links), attachments: [await invoiceFile(invoice, order.orderNumber)] }));
  if (!sent) return fail(`Factura ${invoice.number} emitida, pero el email no ha salido. Vuelve a pulsar para mandarla.`);
  await deps.orders.logEvent(order.id, "invoice_email_sent", { number: invoice.number });
  return done(`Factura ${invoice.number} enviada a ${order.customerEmail}.`);
}

/** Emite los tickets que faltan (pedidos anteriores a tener los datos fiscales). */
export async function issuePendingInvoices(deps: AdminDeps, limit = 40): Promise<ActionResult> {
  const { config = STORE_CONFIG, legalName = SITE.legalName } = deps;
  if (!invoicesReady(config, legalName)) return fail("Faltan el nombre del titular y el régimen de IVA.");
  const { ids, total } = await deps.aftersales.ordersWithoutInvoice(limit);
  let issued = 0;
  for (const id of ids) {
    const order = await deps.orders.getOrder(id);
    if (!order || !(await issueOrderInvoice(order, deps.aftersales, { config, legalName }))) continue;
    if (order.amountRefunded > 0) await afterRefund(id, cents(order.amountRefunded), deps.aftersales, config);
    issued++;
  }
  const left = total - issued;
  return done(`${issued} ${issued === 1 ? "factura emitida" : "facturas emitidas"}.${left > 0 ? ` Quedan ${left}.` : ""}`);
}

/* ─────────────── Cambios y devoluciones ─────────────── */

const RETURN_ERRORS: Record<string, string> = {
  not_found: "No se encontró la solicitud.",
  invalid_transition: "Esta solicitud ya ha cambiado de estado. Repásala.",
  note_required: "Explica al cliente por qué no se acepta.",
};
/** La etiqueta viaja dentro de la petición: Vercel admite 4,5 MB en total. */
const MAX_LABEL = 4_000_000;

async function readLabel(form: FormData): Promise<Uint8Array | string | null> {
  const file = form.get("etiqueta");
  if (!(file instanceof File) || !file.size) return null;
  if (file.size > MAX_LABEL) return "El PDF de la etiqueta pesa demasiado (máximo 4 MB).";
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-" ? bytes : "La etiqueta tiene que ser un PDF.";
}

export async function returnAction(id: string, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const request = await deps.aftersales.getReturn(id);
  if (!request) return fail(RETURN_ERRORS.not_found);
  try {
    return await updateReturn(request, form, deps);
  } catch (e) {
    if (e instanceof DbError && RETURN_ERRORS[e.message]) return fail(RETURN_ERRORS[e.message]);
    throw e;
  }
}

async function updateReturn(r: ReturnRequest, form: FormData, deps: AdminDeps): Promise<ActionResult> {
  const { aftersales } = deps;
  const data = { carrier: field(form, "transportista", 60), tracking_number: field(form, "seguimiento", 80), tracking_url: field(form, "enlace", 500) };
  if (data.tracking_url && !data.tracking_url.startsWith("https://")) return fail(FULFILLMENT_ERRORS.invalid_tracking_url);
  const note = field(form, "nota", 1000);

  /** Guarda, avisa al cliente y quita la marca del pedido. */
  const finish = async (updated: ReturnRequest, text: string, files: EmailAttachment[] = []): Promise<ActionResult> => {
    if (["completed", "rejected", "cancelled"].includes(updated.status) && updated.order) await clearAttention(updated.order.id, updated.number, deps);
    if (checked(form, "reponer")) await alertWaiting(deps);
    const email = renderReturnUpdate(updated, deps.links, files.length > 0);
    if (!email) return done(text);
    const sent = await tryEmail(updated.number, () => deps.send({ to: updated.customerEmail, ...email, ...(files.length && { attachments: files }) }));
    return sent ? done(`${text} Hemos avisado a ${firstName(updated.customerName)}.`) : fail(`${text} El email no ha salido: escríbele a ${updated.customerEmail}.`);
  };

  switch (field(form, "accion")) {
    case "etiqueta": {
      const label = await readLabel(form);
      if (typeof label === "string") return fail(label);
      if (!label && !data.carrier) return fail("Sube la etiqueta en PDF o escribe el transportista que pasa a recogerlo.");
      return finish(await aftersales.updateReturn(r.id, "label_sent", data), "Etiqueta mandada.", label ? [{ filename: `etiqueta-${r.number}.pdf`, content: label }] : []);
    }
    case "recibido": {
      const inspection = field(form, "estado") as Inspection | null;
      if (!inspection || !["ok", "used", "damaged"].includes(inspection)) return fail("Marca cómo ha llegado.");
      return finish(await aftersales.updateReturn(r.id, "received", { inspection, inspection_note: field(form, "revision", 500), restock: checked(form, "reponer") }), "Paquete apuntado como recibido.");
    }
    case "devolver": {
      const order = r.order && (await deps.orders.getOrder(r.order.id));
      if (!order || !canRefund(order, deps.gateway)) return fail("Esta solicitud no tiene un cobro de Stripe que devolver.");
      const amount = readAmount(form, order);
      if (typeof amount === "string") return fail(amount);
      // Una sola devolución por solicitud, aunque se repita el envío
      const paid = await refund(order, amount, `refund_${r.id}`, deps);
      if (typeof paid === "string") return fail(paid);
      const updated = await aftersales.updateReturn(r.id, "completed", { refund_amount: amount, stripe_refund_id: paid.id, restock: checked(form, "reponer"), admin_note: note });
      return finish(updated, `Devueltos ${formatPrice(amount)}.`, paid.invoice ? [await invoiceFile(paid.invoice, order.orderNumber)] : []);
    }
    case "cerrar":
      return finish(await aftersales.updateReturn(r.id, "completed", { ...data, restock: checked(form, "reponer"), admin_note: note }), r.kind === "exchange" ? "Cambio terminado." : "Solicitud resuelta.");
    case "rechazar":
      return finish(await aftersales.updateReturn(r.id, "rejected", { admin_note: note }), "Solicitud no aceptada.");
    case "anular":
      return finish(await aftersales.updateReturn(r.id, "cancelled", { admin_note: note }), "Solicitud anulada.");
    default:
      return fail("Acción no válida.");
  }
}
