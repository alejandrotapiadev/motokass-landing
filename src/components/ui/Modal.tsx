import { useEffect, useId, useRef } from "react";
import Icon from "./Icon";
import "./modal.css";

interface Props {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** "modal": centrado; "side": panel a la derecha (mini-carrito). */
  kind?: "modal" | "side";
  className?: string;
}

/** Ventana sobre la página con <dialog>: el navegador se ocupa del foco y de Escape. */
export default function Modal({ title, onClose, children, kind = "modal", className = "" }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (typeof d.showModal === "function") {
      if (!d.open) d.showModal();
    } else d.setAttribute("open", "");
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`mdl mdl--${kind} ${className}`}
      aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="mdl__box">
        <header className="mdl__head">
          <h2 className="sub-title" id={id}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar"><Icon name="close" size={24} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
