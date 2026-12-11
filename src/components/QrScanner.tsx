import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { tr } from "../i18n";

/**
 * Reads a QR code with the camera, inside Zomello's own page: the Android app uses this to scan the computer's
 * pairing code (Settings > Phones & tablets > Pair a device). It needs nothing from Google, so it also works on
 * phones without Google Play Services and in the F-Droid build. iPhone and iPad keep Apple's own scanner
 * (the barcode-scanner plugin).
 *
 * The decoder (jsQR) is only loaded once the camera is on. Back, Esc and Cancel close it.
 */
export function QrScanner({ onResult, onClose, onError }: { onResult: (text: string) => void; onClose: () => void; onError: (why: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped) return stop();
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        const { default: jsQR } = await import("jsqr");
        if (stopped) return;
        setReady(true);
        const look = () => {
          if (stopped) return;
          if (ctx && v.videoWidth) {
            // A smaller copy is plenty for a code on a screen, and quick to read.
            const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
            if (code?.data) {
              stop();
              onResult(code.data);
              return;
            }
          }
          timer = window.setTimeout(look, 150);
        };
        look();
      } catch (e) {
        stop();
        const name = e instanceof DOMException ? e.name : "";
        onError(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "none" : "other");
      }
    })();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      stop();
      document.removeEventListener("keydown", onKey);
    };
    // Runs once per opening; the callbacks belong to that opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    // modal-backdrop: Android's Back button closes it like any other window (routing.ts).
    <div className="modal-backdrop qr-scanner" role="dialog" aria-label={tr("Scan the QR code on your computer")}>
      <video ref={video} className="qr-video" playsInline muted />
      <div className="qr-frame" aria-hidden="true" />
      <p className="qr-hint">{ready ? tr("Point the camera at the QR code on your computer.") : tr("Starting the camera…")}</p>
      <button className="btn qr-cancel" onClick={onClose}>
        <X size={16} /> {tr("Cancel")}
      </button>
    </div>
  );
}
