/**
 * Modelo de inteligencia artificial (Groq) del asistente y de los borradores
 * del blog. Solo servidor.
 *
 * Groq retira modelos cada pocos meses. Si deja de contestar, se cambia con la
 * variable GROQ_MODEL, sin tocar el código. Avisos de retirada:
 * https://console.groq.com/docs/deprecations
 */
import { createGroq, type GroqLanguageModelOptions } from "@ai-sdk/groq";

const env = import.meta.env;
const modelId = (): string => env.GROQ_MODEL || "openai/gpt-oss-120b";

export const aiReady = (): boolean => Boolean(env.GROQ_API_KEY);
export const aiModel = () => createGroq({ apiKey: env.GROQ_API_KEY })(modelId());

/** Los gpt-oss razonan antes de contestar: poco, para tardar y gastar menos. */
export const aiOptions = (): { groq: GroqLanguageModelOptions } => ({
  groq: modelId().startsWith("openai/gpt-oss") ? { reasoningEffort: "low" } : {},
});
