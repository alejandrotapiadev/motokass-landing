/**
 * Baja de la publicidad con un clic (solo servidor). El enlace lleva el email
 * firmado: no caduca, no hace falta guardar nada y nadie puede dar de baja a
 * otro cambiando la dirección.
 */
import { isMissingInDb, type RpcCaller } from "./commerce/orders-repo";
import { orderSecret, same, sign } from "./commerce/order-access";

const signature = (email: string, secret: string) => sign(secret, `baja:${email}`);

export function unsubscribeUrl(email: string, siteUrl: string, secret = orderSecret()): string {
  const to = email.trim().toLowerCase();
  return `${siteUrl}/baja?t=${Buffer.from(to).toString("base64url")}.${signature(to, secret ?? "")}`;
}

/** Email al que pertenece el enlace, o null si no es nuestro. */
export function readUnsubscribe(token: string | null, secret = orderSecret()): string | null {
  const [data, key] = (token ?? "").split(".");
  if (!secret || !data || !key || data.length > 400) return null;
  const email = Buffer.from(data, "base64url").toString("utf8");
  return same(signature(email, secret), key) ? email : null;
}

export async function unsubscribe(email: string, rpc: RpcCaller): Promise<void> {
  try {
    await rpc("unsubscribe", { p_email: email });
  } catch (e) {
    if (!isMissingInDb(e)) throw e;
    // Sin la migración 20261230 solo existe la lista de novedades
    const { default: supabase } = await import("./supabase");
    const { error } = await supabase.from("subscribers").delete().eq("email", email);
    if (error) throw new Error(error.message);
  }
}
