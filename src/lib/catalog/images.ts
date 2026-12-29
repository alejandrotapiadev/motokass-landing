/**
 * Fotos de producto. El panel guarda cada una en tres tamaños con el mismo
 * nombre (…-1600.webp, …-800.webp, …-400.webp) y marca con «-t» las que tienen
 * el fondo transparente, para poder darles sombra sin que se vea un rectángulo.
 */
const SIZED = /^(.*)-(400|800|1600)(\.(?:webp|jpg|png))$/;
export const PHOTO_SIZES = [400, 800, 1600] as const;

export function photoSrc(src: string, width: (typeof PHOTO_SIZES)[number]): string {
  return src.replace(SIZED, `$1-${width}$3`);
}

export function photoSrcSet(src: string): string | undefined {
  return SIZED.test(src) ? PHOTO_SIZES.map((w) => `${photoSrc(src, w)} ${w}w`).join(", ") : undefined;
}

/** Para emails y la página de pago: JPEG, porque Outlook no enseña WebP. El panel guarda una copia. */
export const photoJpeg = (src: string): string => src.replace(SIZED, "$1-400.jpg");

export const isCutout = (src: string) => /-t(-\d+)?\.(webp|png)$/.test(src);
