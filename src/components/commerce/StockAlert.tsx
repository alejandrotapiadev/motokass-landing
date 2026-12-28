import { useState } from "react";
import { track } from "../../lib/analytics";

interface Props {
  productId: string;
  color: string | null;
  size: string | null;
  /** «la talla XS», «este producto» */
  what: string;
  onClose?: () => void;
}

/** «Avísame cuando vuelva»: un solo email y se borra la dirección. */
export default function StockAlert({ productId, color, size, what, onClose }: Props) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    try {
      const res = await fetch("/api/aviso-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, color, size, email }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      setState(res.ok ? "done" : "error");
      setMessage(data.message ?? data.error ?? "No hemos podido guardar el aviso. Prueba otra vez.");
      if (res.ok) track("stock_alert", { item_id: productId, size });
    } catch {
      setState("error");
      setMessage("No hay conexión. Prueba otra vez.");
    }
  }

  if (state === "done") return <p className="notice notice--ok" role="status">{message}</p>;

  return (
    <form className="alertme" onSubmit={submit}>
      <label className="field">
        <span>Te avisamos cuando vuelva {what}</span>
        <input type="email" required autoComplete="email" placeholder="Tu email" value={email} maxLength={160} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <div className="alertme__btns">
        <button type="submit" className="btn btn--dark btn--sm" disabled={state === "sending"}>{state === "sending" ? "Guardando…" : "Avísame"}</button>
        {onClose && <button type="button" className="alertme__no" onClick={onClose}>No, gracias</button>}
      </div>
      <small>Un solo email y borramos tu dirección. <a className="link" href="/privacidad">Privacidad</a></small>
      {state === "error" && <p className="field__error" role="alert">{message}</p>}
    </form>
  );
}
