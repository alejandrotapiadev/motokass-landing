import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";

const SUGGESTIONS = [
  "¿Cuánto cuesta el envío y cuándo llega?",
  "¿Cómo cambio la talla de un pedido?",
  "¿Tenéis cascos en talla M?",
  "¿Cómo pido cita en el taller?",
];

const textOf = (m: { parts: { type: string; text?: string }[] }) =>
  m.parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("");

/** Convierte las rutas internas del texto (/envios) en enlaces y quita asteriscos sueltos. */
function withLinks(text: string) {
  return text.replace(/\*\*/g, "").split(/(\s|\()/).map((part, i) => {
    const path = /^(\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)([.,;:)?!]*)$/.exec(part);
    return path ? <span key={i}><a href={path[1]}>{path[1]}</a>{path[2]}</span> : part;
  });
}

/** Aviso que manda nuestro servidor; con cualquier otro fallo, el de siempre. */
function serverText(e: Error): string | null {
  try {
    const { error } = JSON.parse(e.message) as { error?: unknown };
    return typeof error === "string" ? error : null;
  } catch {
    return null;
  }
}

/** Conversación con el asistente. Se carga solo al abrirla. */
export default function HelpChat({ phoneDisplay }: { phoneDisplay: string }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const { messages, sendMessage, status } = useChat({
    // Con los últimos mensajes basta para seguir el hilo
    transport: new DefaultChatTransport({ api: "/api/chat", prepareSendMessagesRequest: ({ messages: all }) => ({ body: { messages: all.slice(-8) } }) }),
    onError: (e) => setError(serverText(e) ?? `Ahora mismo no puedo contestar. Escríbenos por WhatsApp o llámanos al ${phoneDisplay}.`),
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages, busy, error]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setError(null);
    sendMessage({ text: text.trim() });
    setInput("");
  };

  return (
    <div className="mk-chat">
      <div className="mk-chat__log" aria-live="polite">
        <p className="mk-chat__note">
          Soy un asistente automático con inteligencia artificial y puedo equivocarme. Para confirmar precio, stock o un pedido, habla con la tienda. No escribas aquí datos personales.
        </p>
        {messages.length === 0 && (
          <div className="mk-chat__sug">
            {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m) => {
          const text = textOf(m as never);
          return text ? <div key={m.id} className={`mk-chat__msg${m.role === "user" ? " mk-chat__msg--me" : ""}`}>{m.role === "user" ? text : withLinks(text)}</div> : null;
        })}
        {status === "submitted" && <div className="mk-chat__msg" aria-label="Escribiendo">···</div>}
        {error && <div className="mk-chat__msg mk-chat__msg--err" role="alert">{error}</div>}
        <div ref={end} />
      </div>
      <form className="mk-chat__form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribe tu pregunta" aria-label="Tu pregunta" maxLength={500} />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Enviar"><Icon name="arrow-right" size={18} /></button>
      </form>
    </div>
  );
}
