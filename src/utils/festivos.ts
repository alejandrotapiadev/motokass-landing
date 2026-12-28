// Festivos laborales de Ávila: nacionales · Castilla y León · locales Ávila
// Cada año hay que añadir el siguiente: sin sus fechas, la web acepta citas en festivo.
const FESTIVOS = new Set([
  // 2026 — calendarioslaborales.com/calendario-laboral-avila-2026.htm
  '2026-01-01', // Año Nuevo
  '2026-01-06', // Reyes Magos
  '2026-04-02', // Jueves Santo
  '2026-04-03', // Viernes Santo
  '2026-04-23', // Día de Castilla y León
  '2026-05-01', // Día del Trabajo
  '2026-05-02', // San Segundo (sábado — ya cerrado, incluido por completitud)
  '2026-08-15', // Asunción de la Virgen (sábado — idem)
  '2026-10-12', // Fiesta Nacional
  '2026-10-15', // Santa Teresa de Jesús
  '2026-11-02', // Todos los Santos (trasladado del domingo 1/11)
  '2026-12-07', // Día de la Constitución (trasladado del domingo 6/12)
  '2026-12-08', // Inmaculada Concepción
  '2026-12-25', // Navidad

  // 2027 — Decreto 7/2026 (BOCYL n.º 61, 30/3/2026) y fiestas locales (BOP Ávila n.º 129, 8/7/2026)
  '2027-01-01', // Año Nuevo
  '2027-01-06', // Reyes Magos
  '2027-03-25', // Jueves Santo
  '2027-03-26', // Viernes Santo
  '2027-04-23', // Día de Castilla y León
  '2027-05-01', // Día del Trabajo (sábado — ya cerrado, incluido por completitud)
  '2027-05-03', // San Segundo (trasladado del domingo 2/5)
  '2027-08-16', // Asunción de la Virgen (trasladada del domingo 15/8)
  '2027-10-12', // Fiesta Nacional
  '2027-10-15', // Santa Teresa de Jesús
  '2027-11-01', // Todos los Santos
  '2027-12-06', // Día de la Constitución
  '2027-12-08', // Inmaculada Concepción
  '2027-12-25', // Navidad (sábado — idem)
]);

export function toDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function esFestivo(date: Date): boolean {
  return FESTIVOS.has(toDateStr(date));
}

export function esDiaCerrado(date: Date): boolean {
  const dow = date.getDay();
  return dow === 0 || dow === 6 || esFestivo(date);
}
