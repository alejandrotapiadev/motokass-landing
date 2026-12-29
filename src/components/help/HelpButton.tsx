import { lazy, Suspense, useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import { track } from "../../lib/analytics";
import "./help.css";

const HelpChat = lazy(() => import("./HelpChat"));

interface Props {
  whatsappNumber: string;
  phone: string;
  phoneDisplay: string;
  schedule: string;
}

const DEFAULT_MESSAGE = "Hola MOTOKASS, tengo una duda: ";

/** Mensaje de WhatsApp según la página: la ficha añade producto y talla. */
function contextMessage(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="mk-help"]')?.content || DEFAULT_MESSAGE;
}

/**
 * Un solo botón de ayuda para toda la web. Lo abren también los elementos
 * con [data-open-help] (cabecera y barra móvil).
 */
export default function HelpButton({ whatsappNumber, phone, phoneDisplay, schedule }: Props) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState(false);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement)?.closest<HTMLElement>("[data-open-help]");
      if (!el) return;
      e.preventDefault();
      last.current = el;
      setMessage(contextMessage());
      setOpen(true);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, chat]);

  function close() {
    setOpen(false);
    setChat(false);
    last.current?.focus?.();
  }

  if (!open) {
    return (
      <button type="button" className="mk-help" data-open-help aria-haspopup="dialog">
        <Icon name="whatsapp" size={20} /> <span>¿Te ayudamos?</span>
      </button>
    );
  }

  return (
    <div className="mk-helpbox" role="dialog" aria-label="Ayuda de MOTOKASS" ref={box}>
      <div className="mk-helpbox__head">
        {chat && (
          <button type="button" onClick={() => setChat(false)} aria-label="Volver a las opciones de ayuda"><Icon name="arrow-left" size={18} /></button>
        )}
        <strong>{chat ? "Asistente automático (IA)" : "¿Te ayudamos?"}</strong>
        <button type="button" onClick={close} aria-label="Cerrar ayuda"><Icon name="close" size={20} /></button>
      </div>
      {chat ? (
        <Suspense fallback={<div className="mk-chat" aria-busy="true" />}>
          <HelpChat phoneDisplay={phoneDisplay} />
        </Suspense>
      ) : (
        <>
          <div className="mk-helpbox__opts">
            <a
              className="mk-helpbox__opt mk-helpbox__opt--wa"
              href={`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track("click_whatsapp", { location: "help" })}
            >
              <span><Icon name="whatsapp" size={20} /></span>
              <span><b>Escríbenos por WhatsApp</b><small>Tallas, disponibilidad y pedidos. Te contesta la tienda.</small></span>
              <Icon name="chevron-right" size={18} />
            </a>
            <a className="mk-helpbox__opt" href={`tel:${phone}`} onClick={() => track("click_call", { location: "help" })}>
              <span><Icon name="phone" size={18} /></span>
              <span><b>{phoneDisplay}</b><small>{schedule}</small></span>
              <Icon name="chevron-right" size={18} />
            </a>
            <button type="button" className="mk-helpbox__opt" onClick={() => setChat(true)}>
              <span><Icon name="bot" size={20} /></span>
              <span><b>Pregunta al asistente</b><small>Respuestas automáticas con inteligencia artificial, a cualquier hora.</small></span>
              <Icon name="chevron-right" size={18} />
            </button>
          </div>
          <div className="mk-helpbox__links">
            <a href="/mi-pedido">Seguir mi pedido</a>
            <a href="/guia-de-tallas">Guía de tallas</a>
            <a href="/envios">Envíos y devoluciones</a>
          </div>
        </>
      )}
    </div>
  );
}
