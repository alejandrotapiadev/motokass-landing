/**
 * Prepara y sube las fotos de producto (solo navegador): las reduce a los
 * tamaños que usa la web, así se puede subir la foto original de la cámara.
 */
import { PHOTO_SIZES } from "../catalog/images";
import { panelFetch } from "./client";

/** Por debajo de esto, al ampliar se ve borrosa. */
export const MIN_SIDE = 1200;

interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fondo de la foto, mirando el borde en pequeño. */
function readEdges(image: HTMLImageElement): { background: "transparent" | "white" | "photo"; content: Frame } {
  const n = 200;
  const canvas = Object.assign(document.createElement("canvas"), { width: n, height: n });
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  let border = 0, clear = 0, white = 0;
  let left = n, top = n, right = 0, bottom = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const alpha = data[i + 3];
      if (alpha > 12) {
        left = Math.min(left, x); right = Math.max(right, x + 1);
        top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      }
      if (x > 1 && y > 1 && x < n - 2 && y < n - 2) continue;
      border++;
      if (alpha <= 12) clear++;
      else if (Math.min(data[i], data[i + 1], data[i + 2]) >= 243) white++;
    }
  }
  const w = image.naturalWidth, h = image.naturalHeight;
  const whole = { x: 0, y: 0, width: w, height: h };
  if (clear / border > 0.7 && right > left) {
    return { background: "transparent", content: { x: (left / n) * w, y: (top / n) * h, width: ((right - left) / n) * w, height: ((bottom - top) / n) * h } };
  }
  return { background: white / border > 0.85 ? "white" : "photo", content: whole };
}

function draw(source: CanvasImageSource, from: Frame, width: number, height: number, fill: string | null, inside: Frame = { x: 0, y: 0, width, height }): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(source, from.x, from.y, from.width, from.height, inside.x, inside.y, inside.width, inside.height);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));

/** La foto en grande: cuadrada si el producto está recortado o sobre blanco; si no, con su encuadre. */
function compose(image: HTMLImageElement): { canvas: HTMLCanvasElement; transparent: boolean } {
  const max = PHOTO_SIZES[PHOTO_SIZES.length - 1];
  const { background, content } = readEdges(image);
  if (background === "photo") {
    const scale = Math.min(1, max / Math.max(content.width, content.height));
    return { canvas: draw(image, content, Math.round(content.width * scale), Math.round(content.height * scale), "#fff"), transparent: false };
  }
  // Los recortes se centran con el mismo margen, para que todos salgan del mismo tamaño en el listado
  const margin = background === "transparent" ? 1.06 : 1;
  const side = Math.max(content.width, content.height) * margin;
  const size = Math.round(Math.min(max, side));
  const scale = size / side;
  const width = content.width * scale, height = content.height * scale;
  const canvas = draw(image, content, size, size, background === "white" ? "#fff" : null, { x: (size - width) / 2, y: (size - height) / 2, width, height });
  return { canvas, transparent: background === "transparent" };
}

function shrink(canvas: HTMLCanvasElement, max: number, fill: string | null = null): HTMLCanvasElement {
  const scale = Math.min(1, max / Math.max(canvas.width, canvas.height));
  return draw(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height }, Math.round(canvas.width * scale), Math.round(canvas.height * scale), fill);
}

/** Sube una foto y devuelve su dirección y cuánto medía el original. */
export async function uploadPhoto(file: File): Promise<{ url: string; side: number }> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode().catch(() => {
      throw new Error("No se puede abrir. Tiene que ser JPG, PNG o WebP.");
    });
    const { canvas, transparent } = compose(image);
    const [small, medium] = PHOTO_SIZES;
    const middle = shrink(canvas, medium);
    const versions = [shrink(middle, small), middle, canvas];

    const body = new FormData();
    const webp = await Promise.all(versions.map((c) => toBlob(c, "image/webp", 0.82)));
    if (webp.every((b) => b?.type === "image/webp")) {
      webp.forEach((b, i) => body.append(`foto-${PHOTO_SIZES[i]}`, b!));
      if (transparent) body.append("transparente", "1");
      const jpeg = await toBlob(shrink(middle, small, "#fff"), "image/jpeg", 0.85);
      if (jpeg) body.append("foto-email", jpeg);
    } else {
      // Safari no sabe guardar en WebP: JPEG sobre blanco
      const jpeg = await Promise.all(versions.map((c) => toBlob(shrink(c, Math.max(c.width, c.height), "#fff"), "image/jpeg", 0.86)));
      jpeg.forEach((b, i) => b && body.append(`foto-${PHOTO_SIZES[i]}`, b));
    }
    const { url } = await panelFetch<{ url: string }>("/admin/api/archivo", { method: "POST", body });
    return { url, side: Math.max(image.naturalWidth, image.naturalHeight) };
  } finally {
    URL.revokeObjectURL(source);
  }
}

export async function uploadPdf(file: File): Promise<string> {
  if (file.size > 4_000_000) throw new Error("El PDF pesa más de 4 MB. Busca una versión más ligera.");
  const body = new FormData();
  body.append("documento", file);
  return (await panelFetch<{ url: string }>("/admin/api/archivo", { method: "POST", body })).url;
}
