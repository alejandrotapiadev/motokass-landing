/** Peticiones del panel desde el navegador. */
export class PanelError extends Error {
  /** Errores por campo, si los hay. */
  fields: Record<string, string>;
  constructor(message: string, fields: Record<string, string> = {}) {
    super(message);
    this.fields = fields;
  }
}

/** Devuelve los datos o lanza un PanelError con un mensaje que se puede enseñar. */
export async function panelFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new PanelError("No hay conexión. Prueba otra vez.");
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data as T;
  if (response.status === 413) throw new PanelError("El archivo pesa demasiado.");
  throw new PanelError(data?.error ?? "No se ha podido hacer. Prueba otra vez.", data?.errors);
}

export const postJson = <T>(url: string, body: unknown): Promise<T> =>
  panelFetch<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
