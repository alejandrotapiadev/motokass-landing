/** POST /api/chat — asistente de la web. Contesta con datos de la tienda (lib/ai/assistant.ts). */
export const prerender = false;

import type { APIRoute } from "astro";
import { streamText } from "ai";
import { aiModel, aiOptions, aiReady } from "@/lib/ai/model";
import { assistantPrompt, readTurns } from "@/lib/ai/assistant";
import { getSearchDocs } from "@/lib/catalog/search-index";
import { json, readJson } from "@/lib/http";
import { isSameOrigin } from "@/lib/origin";
import { getClientIp, isRateLimited } from "@/lib/rateLimit";

/** Al cliente nunca le llega un error técnico. */
const FAIL = "Ahora mismo no puedo contestar. Escríbenos por WhatsApp o llámanos y te ayudamos.";
const log = (e: unknown) => console.error("[chat]", e instanceof Error ? e.message : String(e));

export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: "Petición no válida." }, 403);
  if (isRateLimited(`chat:${getClientIp(request)}`, { max: 12, windowMs: 10 * 60 * 1000 })) {
    return json({ error: "Has hecho muchas preguntas seguidas. Espera unos minutos o escríbenos por WhatsApp." }, 429);
  }
  const turns = readTurns(await readJson(request).catch(() => null));
  if (!turns) return json({ error: "Escribe tu pregunta." }, 400);
  if (!aiReady()) return json({ error: FAIL }, 503);

  try {
    const result = streamText({
      model: aiModel(),
      providerOptions: aiOptions(),
      system: assistantPrompt(turns, await getSearchDocs()),
      messages: turns,
      temperature: 0.2,
      maxOutputTokens: 900, // incluye lo que razona antes de contestar
      maxRetries: 1,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
      onError: ({ error }) => log(error),
    });
    return result.toUIMessageStreamResponse({ sendReasoning: false, onError: () => FAIL });
  } catch (e) {
    log(e);
    return json({ error: FAIL }, 500);
  }
};
