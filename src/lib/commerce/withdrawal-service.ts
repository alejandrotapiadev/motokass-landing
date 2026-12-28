/**
 * Desistimiento online (art. 106 bis de la Ley de consumidores).
 *
 * Reglas: pedir solo lo imprescindible, aceptarlo siempre y mandar un
 * justificante con el contenido, la fecha y la hora. Si la base de datos o el
 * correo fallan, la otra vía basta para que el cliente no pierda su derecho.
 */
import { z } from "astro/zod";
import type { EmailSender } from "../email/layout";
import { renderWithdrawalForStore, renderWithdrawalReceipt, type WithdrawalReceipt } from "./aftersales-emails";
import type { AftersalesRepo, Withdrawal } from "./aftersales-repo";
import type { EmailLinks } from "./order-emails";

export const withdrawalSchema = z.object({
  name: z.string().trim().min(2, "Escribe tu nombre y apellidos.").max(120),
  orderNumber: z.string().trim().min(3, "Escribe el número de pedido.").max(40),
  email: z.string().trim().toLowerCase().min(1, "Escribe tu email.").max(254).email("Revisa el email: parece incompleto."),
  details: z.string().trim().max(1000).optional().transform((v) => v || null),
});
export type WithdrawalInput = z.infer<typeof withdrawalSchema>;

export interface WithdrawalDeps {
  aftersales: AftersalesRepo | null;
  send: EmailSender;
  storeEmail: string;
  links: EmailLinks;
  now?: () => Date;
}

export interface WithdrawalResult {
  receipt: WithdrawalReceipt;
  /** El justificante ha salido por email. */
  emailed: boolean;
  /** Solo se enseñan datos del pedido si el email es el del pedido. */
  orderId: string | null;
}

/** null si no se ha podido ni guardar ni avisar a la tienda: hay que ofrecer otra vía. */
export async function registerWithdrawal(input: WithdrawalInput, deps: WithdrawalDeps): Promise<WithdrawalResult | null> {
  let saved: Withdrawal | null = null;
  try {
    saved = (await deps.aftersales?.createWithdrawal(input)) ?? null;
  } catch (e) {
    console.error("[desistimiento] no se ha podido guardar", (e as Error).message);
  }
  const receipt: WithdrawalReceipt = {
    number: saved?.number ?? null, at: saved?.createdAt ?? (deps.now?.() ?? new Date()).toISOString(),
    name: input.name, orderNumber: input.orderNumber, email: input.email, details: input.details,
  };
  const info = { orderFound: Boolean(saved?.orderId), emailMatches: Boolean(saved?.emailMatches), saved: Boolean(saved) };

  const [customer, store] = await Promise.allSettled([
    deps.send({ to: input.email, ...renderWithdrawalReceipt(receipt) }),
    // Un reenvío del mismo desistimiento no vuelve a avisar a la tienda
    saved?.existing ? Promise.resolve() : deps.send({ to: deps.storeEmail, ...renderWithdrawalForStore(receipt, info, deps.links) }),
  ]);
  const emailed = customer.status === "fulfilled";
  if (saved && emailed) await deps.aftersales!.markReceiptSent(saved.id).catch(() => undefined);
  if (!emailed) console.error("[desistimiento] justificante sin enviar", saved?.number ?? "sin número");
  if (!saved && store.status === "rejected") return null;
  return { receipt, emailed, orderId: saved?.emailMatches ? saved.orderId : null };
}
