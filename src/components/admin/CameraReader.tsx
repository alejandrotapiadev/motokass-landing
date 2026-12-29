import { useEffect, useRef, useState } from "react";
import { cameraError, startCamera } from "../../lib/admin/barcode";
import "./camera-reader.css";

/** La cámara del móvil leyendo códigos de barras. Se apaga al quitarla de la página. */
export default function CameraReader({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const give = useRef(onCode);
  give.current = onCode;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    let stop: (() => void) | null = null;
    startCamera(video.current!, (code) => give.current(code))
      .then((off) => (gone ? off() : (stop = off)))
      .catch((e) => !gone && setError(cameraError(e)));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  if (error) return <p className="notice notice--warn" role="alert">{error}</p>;
  return (
    <div className="cam">
      <video ref={video} muted playsInline />
      <i aria-hidden="true" />
      <p>Pon el código dentro del recuadro</p>
    </div>
  );
}
