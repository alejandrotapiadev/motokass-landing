import { useEffect, useRef, useState } from "react";
import { checkPostalCode, provinceOf, townsOf } from "../../lib/commerce/postal";

export interface AddressValue {
  postalCode: string;
  city: string;
  line1: string;
}

interface Props {
  value: AddressValue;
  onChange: (patch: Partial<AddressValue>) => void;
  /** Errores por campo ("address.city") y prefijo de esta dirección. */
  errors: Record<string, string>;
  prefix: string;
  lineLabel?: string;
  /** Comprueba que enviamos a ese código postal (no hace falta en la dirección fiscal). */
  delivery?: boolean;
  /** Atajo a la recogida cuando no enviamos a esa zona. */
  onPickup?: () => void;
}

const OTHER = "__otra";

/** Dirección con el código postal primero: la localidad y la provincia se rellenan solas. */
export default function AddressFields({ value, onChange, errors, prefix, lineLabel = "Dirección", delivery = true, onPickup }: Props) {
  const { postalCode: cp, city } = value;
  const [towns, setTowns] = useState<string[]>([]);
  const [other, setOther] = useState(false);
  // Al volver a la página con todo escrito no se borra la localidad
  const filledFor = useRef(city ? cp : "");
  const cityNow = useRef(city);
  cityNow.current = city;

  const status = checkPostalCode(cp);
  const known = /^\d{5}$/.test(cp) ? provinceOf(cp) : null;

  useEffect(() => {
    if (!known) return setTowns([]);
    let cancelled = false;
    townsOf(cp).then((list) => {
      if (cancelled) return;
      setTowns(list);
      if (filledFor.current === cp) return setOther(Boolean(cityNow.current) && list.length > 1 && !list.includes(cityNow.current));
      filledFor.current = cp;
      setOther(false);
      if (!list.includes(cityNow.current)) onChange({ city: list.length === 1 ? list[0] : "" });
    });
    return () => {
      cancelled = true;
    };
  }, [cp, known]);

  const invalid = status === "invalid" || (cp.length === 5 && !known) ? "Ese código postal no existe. Revisa los números." : null;
  const err = (key: string, extra: string | null = null) => {
    const text = extra ?? errors[`${prefix}.${key}`];
    return text ? <span className="field__error" id={`err-${prefix}.${key}`} role="alert">{text}</span> : null;
  };
  const aria = (key: string, extra: string | null = null) => {
    const bad = Boolean(extra ?? errors[`${prefix}.${key}`]);
    return { "aria-invalid": bad, "aria-describedby": bad ? `err-${prefix}.${key}` : undefined };
  };
  const section = prefix === "billing" ? "billing " : "shipping ";

  return (
    <>
      <label className="field">Código postal
        <input value={cp} inputMode="numeric" autoComplete={`${section}postal-code`} maxLength={5} onChange={(e) => onChange({ postalCode: e.target.value.replace(/\D/g, "").slice(0, 5) })} {...aria("postalCode", invalid)} />
        {err("postalCode", invalid)}
      </label>
      <label className="field">Localidad
        {towns.length > 1 && !other ? (
          <select value={towns.includes(city) ? city : ""} autoComplete={`${section}address-level2`} onChange={(e) => (e.target.value === OTHER ? (setOther(true), onChange({ city: "" })) : onChange({ city: e.target.value }))} {...aria("city")}>
            <option value="" disabled>Elige tu localidad</option>
            {towns.map((t) => <option key={t} value={t}>{t}</option>)}
            <option value={OTHER}>Otra…</option>
          </select>
        ) : (
          <input value={city} maxLength={80} autoComplete={`${section}address-level2`} className={towns.includes(city) ? "is-auto" : undefined} onChange={(e) => onChange({ city: e.target.value })} {...aria("city")} />
        )}
        {err("city") ?? <small>{known ? `Provincia: ${known}.` : "Se rellena sola con el código postal."}</small>}
      </label>
      {delivery && known && status === "not_served" && (
        <div className="notice notice--warn full" role="alert">
          Por ahora no enviamos a {known}. {onPickup ? <>Puedes <button type="button" className="link" onClick={onPickup}>recogerlo gratis en Ávila</button> o preguntarnos por WhatsApp.</> : "Escríbenos por WhatsApp y lo miramos."}
        </div>
      )}
      <label className="field full">{lineLabel}
        <input value={value.line1} maxLength={120} autoComplete={`${section}address-line1`} placeholder="Calle, número, piso y puerta" onChange={(e) => onChange({ line1: e.target.value })} {...aria("line1")} />
        {err("line1")}
      </label>
    </>
  );
}
