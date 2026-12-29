/**
 * Lector de códigos de barras con la cámara del móvil (solo navegador).
 * Usa el lector del propio teléfono si lo tiene (Android) y, si no, uno en
 * JavaScript que se descarga solo cuando hace falta (iPhone).
 */
type Reader = (video: HTMLVideoElement) => Promise<string | null>;

interface NativeDetector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"];

async function nativeReader(): Promise<Reader | null> {
  const Detector = (window as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  const supported = (await Detector?.getSupportedFormats().catch(() => [])) ?? [];
  if (!Detector || !supported.includes("ean_13")) return null;
  const detector = new Detector({ formats: FORMATS.filter((f) => supported.includes(f)) });
  return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
}

async function scriptReader(): Promise<Reader> {
  const z = await import("@zxing/library");
  const reader = new z.MultiFormatReader();
  reader.setHints(new Map<number, unknown>([
    [z.DecodeHintType.POSSIBLE_FORMATS, [z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E, z.BarcodeFormat.CODE_128]],
    [z.DecodeHintType.TRY_HARDER, true],
  ]));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (video) => {
    // Solo la franja central, que es donde se apunta: más rápido y con menos errores
    const w = video.videoWidth, h = Math.round(video.videoHeight * 0.5);
    if (!w || !h) return null;
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(video, 0, (video.videoHeight - h) / 2, w, h, 0, 0, w, h);
    try {
      return reader.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(new z.HTMLCanvasElementLuminanceSource(canvas)))).getText();
    } catch {
      return null; // en esta imagen no hay ningún código
    } finally {
      reader.reset();
    }
  };
}

/** Enciende la cámara y avisa de cada código. Devuelve la función que la apaga. */
export async function startCamera(video: HTMLVideoElement, onCode: (code: string) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const read = (await nativeReader()) ?? (await scriptReader());

  let on = true;
  let last = "";
  let given = "";
  let seenAt = 0;
  const look = async () => {
    if (!on) return;
    const code = await read(video).catch(() => null);
    const now = Date.now();
    // Valen dos lecturas iguales seguidas. El mismo código solo vuelve a contar si antes se ha
    // quitado de delante: así no se resta dos veces la misma unidad.
    if (on && code && code === last && (code !== given || now - seenAt > 1500)) {
      given = code;
      seenAt = now;
      navigator.vibrate?.(60);
      onCode(code);
    } else if (code === given && now - seenAt <= 1500) seenAt = now;
    last = code ?? "";
    setTimeout(look, 120);
  };
  void look();
  return () => {
    on = false;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}

/** Explica por qué no se puede usar la cámara. */
export function cameraError(e: unknown): string {
  const name = (e as Error)?.name;
  if (name === "NotAllowedError") return "El navegador no tiene permiso para usar la cámara. Actívalo en los ajustes de la página.";
  if (name === "NotFoundError") return "Este aparato no tiene cámara. Escribe el código o usa un lector.";
  return "No se puede encender la cámara. Escribe el código o usa un lector.";
}
