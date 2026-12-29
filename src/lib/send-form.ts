/**
 * Envía un formulario por JSON sin salir de la página. El navegador comprueba
 * los campos (required, type, minlength) y el servidor vuelve a hacerlo.
 *
 * Marcado: un [data-form-error] dentro del formulario y, justo después de él,
 * un [data-form-ok] oculto que ocupa su sitio al terminar. `onOk` recibe lo
 * enviado y lo que contesta el servidor.
 */
export function sendForm(form: HTMLFormElement, url: string, onOk?: (sent: Record<string, string>, reply: Record<string, string>) => void): void {
  const error = form.querySelector<HTMLElement>("[data-form-error]")!;
  const button = form.querySelector<HTMLButtonElement>("[type=submit]")!;
  const label = button.innerHTML;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
    error.hidden = true;
    button.disabled = true;
    button.textContent = "Enviando…";
    let message = "No hay conexión. Comprueba tu internet y vuelve a probar.";
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (res.ok) {
        const ok = form.nextElementSibling as HTMLElement;
        onOk?.(data, await res.json().catch(() => ({})));
        form.hidden = true;
        ok.hidden = false;
        ok.focus();
        return;
      }
      message = (await res.json().catch(() => null))?.error ?? "No hemos podido enviarlo. Vuelve a probar en un momento.";
    } catch {
      /* sin conexión: se queda el primer mensaje */
    }
    error.textContent = message;
    error.hidden = false;
    button.disabled = false;
    button.innerHTML = label;
  });
}
