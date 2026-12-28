/** Código postal que ha escrito el cliente: se guarda solo en su navegador. */
const KEY = "mk_cp";

export function readPostal(): string {
  try {
    const v = localStorage.getItem(KEY) ?? "";
    return /^\d{5}$/.test(v) ? v : "";
  } catch {
    return "";
  }
}

export function savePostal(cp: string): void {
  try {
    localStorage.setItem(KEY, cp);
  } catch {
    /* modo privado: no pasa nada, lo vuelve a escribir */
  }
}
