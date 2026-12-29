/** Guardar, publicar y borrar productos desde el panel (solo servidor). */
import { z } from "astro/zod";
import { missingText, saveError, slugFor, toForm, toPayload, validate, type FieldErrors, type ProductForm } from "../catalog/product-form";
import type { SizeGuide } from "../catalog/size-guides";
import { mapGuide } from "../catalog/size-guides-repo";
import { DbError, type RpcCaller } from "../commerce/orders-repo";

const text = (max: number) => z.string().max(max);
const short = text(200);
const id = z.string().uuid();
const units = { ean: text(40), inStore: text(10), reserved: z.number().int().min(0), before: z.number().int(), low: text(10) };

/** Lo que manda el editor. Los límites evitan guardar basura; las reglas están en product-form.ts. */
export const productFormSchema: z.ZodType<ProductForm> = z.object({
  id: id.nullable(), slug: short, active: z.boolean(), wasPublished: z.boolean(), category: text(40), type: text(40),
  uses: z.array(z.enum(["enduro", "trial", "trail-carretera", "primera-moto", "infantil"])).max(5),
  gender: z.enum(["", "hombre", "mujer", "unisex", "infantil"]), season: z.enum(["", "verano", "invierno", "entretiempo", "todo-el-ano"]),
  name: text(120), brand: text(60), model: text(80), sku: text(80), price: text(20), compareAt: text(20), priorConfirmed: z.boolean(), referencePrice: z.number().nullable(),
  description: text(4000), features: text(3000), materials: text(500), technology: text(500),
  images: z.array(text(500)).max(12), colors: z.array(z.object({ name: text(60), hex: text(20).nullish(), images: z.array(text(500)).optional() })).max(20),
  variants: z.array(z.object({ id: id.nullable(), color: text(60), size: text(20), sku: text(100), price: text(20), ...units })).max(120),
  single: z.object(units),
  homologation: text(200), manufacturerName: text(160), manufacturerAddress: text(250), manufacturerContact: text(200), outsideEu: z.boolean(), euResponsible: text(400), warnings: text(1500),
  manualUrl: text(500), conformityUrl: text(500), weightKg: text(10), length: text(10), width: text(10), height: text(10),
  sizeGuideId: z.union([z.literal(""), id]), complementIds: z.array(id).max(8), compatibleModels: z.array(text(120)).max(200), compatibleFrom: text(4), compatibleTo: text(4), manualRank: text(6), supplierLeadDays: text(4),
  featured: z.boolean(), badges: z.array(text(30)).max(5), tags: z.array(text(60)).max(30), cost: text(20), supplier: text(120), supplierRef: text(80), shelf: text(40), notes: text(1000),
}) as unknown as z.ZodType<ProductForm>;

export async function getProductForm(rpc: RpcCaller, productId: string): Promise<ProductForm | null> {
  const row = (await rpc("admin_get_product", { p_id: productId })) as Record<string, unknown> | null;
  return row ? toForm(row) : null;
}

export interface Maker {
  manufacturerName: string;
  manufacturerAddress: string;
  manufacturerContact: string;
  euResponsible: string;
}

/** Lo que el editor necesita saber de los demás productos. */
export interface EditorData {
  others: { id: string; name: string; brand: string; image: string | null; active: boolean }[];
  /** Fabricante de cada marca (en minúsculas), para no escribirlo en cada ficha. */
  makers: Record<string, Maker>;
  guides: SizeGuide[];
}

export async function getEditorData(rpc: RpcCaller, productId: string | null): Promise<EditorData> {
  const { default: supabase } = await import("../supabase");
  const [{ data, error }, guides] = await Promise.all([
    supabase.from("equipment_products").select("id, name, brand, images, active, manufacturer_name, manufacturer_address, manufacturer_contact, eu_responsible").order("updated_at", { ascending: false }).limit(1000),
    rpc("list_size_guides", { p_only_active: true }),
  ]);
  if (error) throw new Error(error.message);
  const makers: Record<string, Maker> = {};
  for (const p of data ?? []) {
    if (p.manufacturer_name) makers[p.brand.toLowerCase()] ??= { manufacturerName: p.manufacturer_name, manufacturerAddress: p.manufacturer_address ?? "", manufacturerContact: p.manufacturer_contact ?? "", euResponsible: p.eu_responsible ?? "" };
  }
  return {
    others: (data ?? []).filter((p) => p.id !== productId).map((p) => ({ id: p.id, name: p.name, brand: p.brand, image: p.images?.[0] ?? null, active: p.active })),
    makers,
    guides: ((guides ?? []) as Parameters<typeof mapGuide>[0][]).map(mapGuide),
  };
}

export type SaveResult = { ok: true; form: ProductForm } | { ok: false; errors: FieldErrors; message: string };

/** Guarda la ficha y la deja publicada o escondida. Al publicar vuelve a comprobar que no falta nada. */
export async function saveProduct(rpc: RpcCaller, form: ProductForm, active: boolean): Promise<SaveResult> {
  const errors = validate(form);
  if (Object.keys(errors).length) return { ok: false, errors, message: "Repasa lo que está en rojo." };
  const missing = active ? missingText(form) : "";
  if (missing) return { ok: false, errors: {}, message: `Para tenerlo publicado falta: ${missing}.` };

  const saved = form.id ? await getProductForm(rpc, form.id) : null;
  if (form.id && !saved) return { ok: false, errors: {}, message: "Este producto ya no existe." };
  // Una dirección que ya ha estado publicada no cambia: hay enlaces por ahí
  const fixed = saved?.wasPublished ? saved.slug : null;
  const base = slugFor(form);
  let slug = fixed ?? base;
  let skuBase = slug;
  for (let n = 2; ; n++) {
    try {
      const r = (await rpc("admin_save_product", { p: toPayload(form, slug, active, skuBase) })) as { id: string };
      return { ok: true, form: (await getProductForm(rpc, r.id))! };
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      if (e.message === "slug_taken" && !fixed && n <= 30) {
        slug = skuBase = `${base}-${n}`;
        continue;
      }
      if (e.message === "sku_taken" && n <= 4) {
        skuBase = `${slug}-${crypto.randomUUID().slice(0, 4)}`;
        continue;
      }
      const known = saveError(e.message, e.details);
      if (!known) throw e;
      return { ok: false, errors: known, message: Object.values(known)[0] };
    }
  }
}
