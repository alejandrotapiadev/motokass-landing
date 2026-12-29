/**
 * Artículos del blog guardados en Supabase (tabla `blog_posts`, solo servidor).
 * Los escribe la IA como borrador y la tienda decide en /admin/blog.
 */
import supabase from "./supabase";
import { articleHtml } from "./sanitize";

export interface DynamicPost {
  id: string;
  slug: string;
  title: string;
  description: string;
  /** HTML escrito por la IA, ya limpio. */
  content: string;
  category: string;
  image: string;
  image_alt: string;
  author: string;
  tags: string[];
  featured: boolean;
  source_urls: string[];
  /** Sin la migración 20261228 no existe: entonces todo cuenta como publicado. */
  status?: "draft" | "published";
  published_at: string;   // ISO string
  created_at: string;
}

export type NewPost = Omit<DynamicPost, "id" | "created_at" | "status">;

const clean = (p: DynamicPost): DynamicPost => ({ ...p, content: articleHtml(p.content) });
const isPublic = (p: DynamicPost) => (p.status ?? "published") === "published";

/** Todos, también los borradores: solo para el panel. */
export async function listPosts(): Promise<DynamicPost[]> {
  const { data, error } = await supabase.from("blog_posts").select("*").order("published_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return ((data as DynamicPost[]) ?? []).map(clean);
}

/** Publicados, del más nuevo al más antiguo. */
export async function getDynamicPosts(category?: string): Promise<DynamicPost[]> {
  try {
    return (await listPosts()).filter((p) => isPublic(p) && (!category || p.category === category));
  } catch (e) {
    console.error("[blog]", (e as Error).message);
    return [];
  }
}

/** null si no existe o sigue en borrador. */
export async function getDynamicPostBySlug(slug: string): Promise<DynamicPost | null> {
  const { data, error } = await supabase.from("blog_posts").select("*").eq("slug", slug).maybeSingle();
  if (error) console.error("[blog]", error.message);
  const post = data as DynamicPost | null;
  return post && isPublic(post) ? clean(post) : null;
}

/** ¿Ya hay artículo de esta semana? Evita repetirlo si la tarea se lanza dos veces. */
export async function hasRecentPost(days = 6): Promise<boolean> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { count, error } = await supabase.from("blog_posts").select("id", { count: "exact", head: true }).gte("created_at", since);
  if (error) throw new Error(error.message);
  return (count ?? 0) > 0;
}

/** Guarda siempre como borrador. Sin la columna `status` falla: mejor eso que publicarlo sin leer. */
export async function insertDraft(post: NewPost): Promise<void> {
  const { error } = await supabase.from("blog_posts").insert({ ...post, status: "draft" });
  if (error) throw new Error(error.message);
}

export async function setPostStatus(id: string, status: "draft" | "published"): Promise<void> {
  const { error } = await supabase.from("blog_posts").update({ status, ...(status === "published" && { published_at: new Date().toISOString() }) }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deletePost(id: string): Promise<void> {
  const { error } = await supabase.from("blog_posts").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
