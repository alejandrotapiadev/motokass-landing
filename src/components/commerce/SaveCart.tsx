import { useState, type FormEvent } from "react";
import Icon from "../ui/Icon";
import type { CartLine } from "../../lib/commerce/cart";
import { track } from "../../lib/analytics";

/** «Te lo mandamos por email»: para seguir en otro dispositivo o pensárselo. */
export default function SaveCart({ lines }: { lines: CartLine[] }) {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState("busy");
    setError(null);
    try {
      const res = await fetch("/api/carrito/guardar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), remind: form.has("remind"), items: lines.map(({ productId, color, size, quantity }) => ({ productId, color, size, quantity })) }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error);
      track("save_cart", { items: lines.length });
      setState("sent");
    } catch (err) {
      setError((err as Error).message || "No hemos podido mandarlo. Vuelve a probar en un momento.");
      setState("idle");
    }
  }

  if (state === "sent") return <p className="notice notice--ok cart__save" role="status"><Icon name="mail" size={18} /> Te lo hemos mandado. Mira también en el correo no deseado.</p>;
  return (
    <details className="cart__save">
      <summary><Icon name="mail" size={18} /> ¿Lo dejas para luego? Te lo mandamos por email</summary>
      <form onSubmit={submit}>
        <label className="field">Email <input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        <button type="submit" className="btn btn--dark" disabled={state === "busy"}>{state === "busy" ? "Enviando…" : "Enviar"}</button>
        <label className="check"><input type="checkbox" name="remind" /><span>Recordádmelo una vez mañana, si no lo he comprado (opcional)</span></label>
        {error && <p className="field__error" role="alert">{error}</p>}
        <small className="is-muted">Usamos tu email solo para esto y lo borramos a los 30 días. <a className="link" href="/privacidad">Privacidad</a></small>
      </form>
    </details>
  );
}
