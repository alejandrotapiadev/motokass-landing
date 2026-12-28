import { useState, type FormEvent } from "react";
import AddressFields, { type AddressValue } from "../commerce/AddressFields";
import { provinceOf } from "../../lib/commerce/postal";

/** Dirección y teléfono de un pedido ya pagado. */
export default function AddressForm({ address, phone }: { address: AddressValue; phone: string }) {
  const [value, setValue] = useState(address);
  const [tel, setTel] = useState(phone);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/mi-pedido/direccion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: { ...value, province: provinceOf(value.postalCode) ?? "", country: "ES" }, phone: tel }),
      });
      if (res.ok) return window.location.assign("/mi-pedido?ok=direccion");
      const data = await res.json().catch(() => ({}));
      setErrors(data.fields ?? {});
      setMessage(data.fields ? null : data.error ?? "No hemos podido guardar la dirección.");
    } catch {
      setMessage("No hemos podido guardar la dirección. Revisa tu conexión.");
    }
    setSending(false);
  }

  return (
    <form className="card" onSubmit={send} noValidate>
      <div className="fields fields--stack">
        <AddressFields value={value} onChange={(patch) => setValue((v) => ({ ...v, ...patch }))} errors={errors} prefix="address" />
        <label className="field full">Teléfono
          <input type="tel" value={tel} autoComplete="tel" maxLength={20} onChange={(e) => setTel(e.target.value)} aria-invalid={Boolean(errors.phone)} />
          {errors.phone ? <span className="field__error" role="alert">{errors.phone}</span> : <small>Lo usa el repartidor.</small>}
        </label>
        {message && <p className="notice notice--error full" role="alert">{message}</p>}
        <button className="btn btn--accent full" disabled={sending}>{sending ? "Guardando…" : "Guardar la dirección"}</button>
      </div>
    </form>
  );
}
