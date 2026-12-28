import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import Modal from "../ui/Modal";
import { isCutout, photoSrc, photoSrcSet } from "../../lib/catalog/images";

interface Props {
  images: string[];
  name: string;
  icon: string;
  children?: React.ReactNode;
}

const cls = (src: string) => (isCutout(src) ? "is-cutout" : "is-photo");

/** Fotos deslizables con el dedo, miniaturas y ampliación. */
export default function ProductGallery({ images, name, icon, children }: Props) {
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const n = images.length;

  // Otro color, otras fotos: se empieza por la primera
  useEffect(() => {
    setIndex(0);
    track.current?.scrollTo?.({ left: 0 });
  }, [images]);

  const go = (i: number) => {
    const next = (i + n) % n;
    setIndex(next);
    const el = track.current;
    el?.scrollTo?.({ left: next * el.clientWidth, behavior: "smooth" });
  };

  if (!n) {
    return (
      <div className="gal gal--single">
        <div className="gal__main"><span className="gal__empty"><Icon name={icon} size={120} strokeWidth={1} /></span>{children}</div>
      </div>
    );
  }

  return (
    <div className={`gal${n === 1 ? " gal--single" : ""}`}>
      {n > 1 && (
        <div className="gal__thumbs">
          {images.map((src, i) => (
            <button key={src} type="button" className={cls(src)} aria-label={`Foto ${i + 1} de ${n}`} aria-current={i === index} onClick={() => go(i)}>
              <img src={photoSrc(src, 400)} alt="" width={84} height={84} loading={i > 4 ? "lazy" : undefined} />
            </button>
          ))}
        </div>
      )}
      <div className="gal__main">
        <div
          className="gal__track"
          ref={track}
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            if (i !== index && i < n) setIndex(i);
          }}
        >
          {images.map((src, i) => (
            <button key={src} type="button" className={`gal__slide ${cls(src)}`} onClick={() => setZoom(true)} aria-label={`Ampliar foto ${i + 1}`} tabIndex={i === index ? 0 : -1}>
              <img
                src={photoSrc(src, 800)}
                srcSet={photoSrcSet(src)}
                sizes="(max-width: 900px) 100vw, 640px"
                alt={i === 0 ? name : `${name}, foto ${i + 1}`}
                width={900}
                height={900}
                loading={i === 0 ? "eager" : "lazy"}
                fetchPriority={i === 0 ? "high" : undefined}
              />
            </button>
          ))}
        </div>
        {children}
        <button type="button" className="gal__zoom" onClick={() => setZoom(true)}><Icon name="search" size={16} /> Ampliar</button>
      </div>
      {zoom && <Zoom images={images} name={name} start={index} onClose={() => setZoom(false)} />}
    </div>
  );
}

function Zoom({ images, name, start, onClose }: { images: string[]; name: string; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [big, setBig] = useState(false);
  const n = images.length;
  const move = (d: number) => {
    setBig(false);
    setI((x) => (x + d + n) % n);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") move(-1);
      if (e.key === "ArrowRight") move(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Modal title={n > 1 ? `Foto ${i + 1} de ${n}` : "Foto"} onClose={onClose} className="zoom">
      <div className={`zoom__view${big ? " is-big" : ""}`}>
        <img src={photoSrc(images[i], 1600)} alt={name} onClick={() => setBig((b) => !b)} />
      </div>
      {n > 1 && (
        <div className="zoom__nav">
          <button type="button" className="btn btn--outline btn--sm" onClick={() => move(-1)}><Icon name="chevron-left" size={18} /> Anterior</button>
          <button type="button" className="btn btn--outline btn--sm" onClick={() => move(1)}>Siguiente <Icon name="chevron-right" size={18} /></button>
        </div>
      )}
    </Modal>
  );
}
