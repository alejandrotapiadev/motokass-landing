/**
 * POST multipart → guarda una foto (en tres tamaños, ya reducidos por el
 * navegador) o un PDF en la carpeta pública «productos» de Storage.
 */
import type { APIRoute } from "astro";
import { isAdmin } from "@/lib/adminSession";
import { PHOTO_SIZES, photoJpeg } from "@/lib/catalog/images";
import { json } from "@/lib/commerce/server";
import { hasDatabase } from "@/lib/admin/panel";

const BUCKET = "productos";
const MAX_BYTES = 4_000_000;

/** El tipo se mira en el contenido, no en el nombre ni en lo que diga el navegador. */
function sniff(b: Uint8Array): { ext: "webp" | "jpg" | "pdf"; type: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (ascii(0, 5) === "%PDF-") return { ext: "pdf", type: "application/pdf" };
  return null;
}

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isAdmin(cookies)) return json({ error: "La sesión ha caducado. Vuelve a entrar en otra pestaña y prueba otra vez." }, 401);
  if (!hasDatabase()) return json({ error: "Sin base de datos configurada." }, 503);
  try {
    const form = await request.formData();
    const read = async (name: string) => {
      const file = form.get(name);
      if (!(file instanceof File) || !file.size || file.size > MAX_BYTES) return null;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const kind = sniff(bytes);
      return kind && { bytes, ...kind };
    };
    const { default: supabase } = await import("@/lib/supabase");
    const bucket = supabase.storage.from(BUCKET);
    const save = async (path: string, f: { bytes: Uint8Array; type: string }) => {
      const { error } = await bucket.upload(path, Buffer.from(f.bytes), { contentType: f.type, cacheControl: "31536000", upsert: false });
      if (error) throw new Error(error.message);
    };
    const name = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}`;

    if (form.has("documento")) {
      const pdf = await read("documento");
      if (pdf?.ext !== "pdf") return json({ error: "Tiene que ser un PDF de menos de 4 MB." }, 400);
      await save(`documentos/${name}.pdf`, pdf);
      return json({ url: bucket.getPublicUrl(`documentos/${name}.pdf`).data.publicUrl });
    }

    const photos = await Promise.all(PHOTO_SIZES.map((size) => read(`foto-${size}`)));
    const ext = photos[0]?.ext;
    if (!ext || ext === "pdf" || photos.some((p) => p?.ext !== ext)) return json({ error: "Esa foto no se puede guardar. Prueba con un JPG o PNG." }, 400);
    // «-t» en el nombre: fondo transparente (ver lib/catalog/images.ts)
    const base = `fotos/${name}${form.get("transparente") === "1" && ext === "webp" ? "-t" : ""}`;
    const email = ext === "webp" ? await read("foto-email") : null;
    await Promise.all([
      ...PHOTO_SIZES.map((size, i) => save(`${base}-${size}.${ext}`, photos[i]!)),
      ...(email?.ext === "jpg" ? [save(photoJpeg(`${base}-400.webp`), email)] : []),
    ]);
    return json({ url: bucket.getPublicUrl(`${base}-${PHOTO_SIZES.at(-1)}.${ext}`).data.publicUrl });
  } catch (e) {
    console.error("[panel/archivo]", (e as Error).message);
    return json({ error: "No se ha podido subir. Prueba otra vez." }, 500);
  }
};
