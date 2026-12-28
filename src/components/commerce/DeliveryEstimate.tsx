import { useEffect, useState } from "react";
import Icon from "../ui/Icon";
import { checkPostalCode, provinceOf } from "../../lib/commerce/postal";
import { betweenDays, pickupPromise, relativeDay, shippingPromise } from "../../lib/commerce/delivery";
import { readPostal, savePostal } from "../../lib/commerce/saved-postal";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import { useNow } from "../../lib/useNow";

/** Código postal → qué día llega o por qué no llega. Se recuerda para el checkout. */
export default function DeliveryEstimate({ leadDays, now: serverNow }: { leadDays: number; now: number }) {
  const [cp, setCp] = useState("");
  const now = useNow(serverNow);
  useEffect(() => setCp(readPostal()), []);

  const status = checkPostalCode(cp);
  const ship = shippingPromise(now, STORE_CONFIG, leadDays);
  const pickup = pickupPromise(now, STORE_CONFIG, leadDays);
  if (!ship && !pickup) return null;

  return (
    <div className="est">
      <label className="est__cp">
        <Icon name="pin" size={18} /> <b>Código postal</b>
        <input
          className="input" inputMode="numeric" autoComplete="postal-code" maxLength={5} placeholder="28045" value={cp}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            setCp(v);
            if (checkPostalCode(v) === "ok") savePostal(v);
          }}
          aria-describedby="est-out"
        />
      </label>
      <p id="est-out" aria-live="polite">
        {status === "ok" && ship && <b className="is-ok">Llega {betweenDays(ship.from, ship.to)}</b>}
        {status === "not_served" && <b className="is-warn">Por ahora no enviamos a {provinceOf(cp)}: solo a {STORE_CONFIG.shipping?.zones}.</b>}
        {status === "invalid" && <b className="is-warn">Ese código postal no existe. Revísalo.</b>}
        {status === "incomplete" && ship && <span className="is-muted">Escríbelo y te decimos qué día te llega.</span>}
      </p>
      {pickup && <p className="is-muted">{status === "not_served" ? "Sí puedes recogerlo" : "También puedes recogerlo"} {relativeDay(pickup, now)} en Ávila{status === "not_served" ? ", o escríbenos y vemos cómo mandártelo" : ""}.</p>}
    </div>
  );
}
