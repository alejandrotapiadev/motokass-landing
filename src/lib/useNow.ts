import { useEffect, useState } from "react";

/**
 * Hora actual sin desajustes al hidratar: empieza con la del servidor y se
 * actualiza al cargar y cada minuto (una página en caché no promete un día pasado).
 */
export function useNow(serverNow: number): Date {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return new Date(now);
}
