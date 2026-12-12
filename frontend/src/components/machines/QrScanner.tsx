import jsQR from "jsqr";
import { Camera, CameraOff, RefreshCw, VideoOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui";

type ScannerStatus = "starting" | "scanning" | "denied" | "unavailable";

const STATUS_MESSAGE: Record<Exclude<ScannerStatus, "scanning">, string> = {
  starting: "Starting the camera…",
  denied: "Camera permission was denied. Allow camera access in the browser, then try again.",
  unavailable: "No usable camera was found. Use the manual machine ID search below.",
};

/**
 * Camera QR scanner. Decoding runs entirely in the browser on frames from getUserMedia,
 * so no image leaves the device. The parent resolves the decoded payload with the API.
 */
export function QrScanner({ onDecode, paused = false }: { onDecode: (text: string) => void; paused?: boolean }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastDecodedRef = useRef<string | null>(null);
  const pausedRef = useRef(paused);
  const decodeRef = useRef(onDecode);
  const [status, setStatus] = useState<ScannerStatus>("starting");
  const [detail, setDetail] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    decodeRef.current = onDecode;
  }, [onDecode]);

  useEffect(() => {
    let cancelled = false;

    function stopStream() {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      const video = videoRef.current;
      if (video) video.srcObject = null;
    }

    function scanFrame() {
      const video = videoRef.current;
      if (!video) {
        frameRef.current = requestAnimationFrame(scanFrame);
        return;
      }
      if (video.readyState >= video.HAVE_ENOUGH_DATA && !pausedRef.current && video.videoWidth > 0) {
        const canvas = canvasRef.current ?? document.createElement("canvas");
        canvasRef.current = canvas;
        const width = 480;
        const height = Math.round((video.videoHeight / video.videoWidth) * width);
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context && height > 0) {
          context.drawImage(video, 0, 0, width, height);
          const image = context.getImageData(0, 0, width, height);
          const decoded = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
          const text = decoded?.data?.trim();
          if (text && text !== lastDecodedRef.current) {
            lastDecodedRef.current = text;
            decodeRef.current(text);
          }
        }
      }
      frameRef.current = requestAnimationFrame(scanFrame);
    }

    async function start() {
      setStatus("starting");
      setDetail(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus("unavailable");
        return;
      }
      // A browser that never answers the camera request must not leave the page waiting.
      const startTimer = window.setTimeout(() => {
        if (cancelled || streamRef.current) return;
        setStatus("unavailable");
        setDetail("The camera did not start. Check that a camera is connected and allowed, or use the manual machine ID search below.");
      }, 8_000);
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: deviceId
          ? { deviceId: { exact: deviceId } }
          : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      };
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        window.clearTimeout(startTimer);
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        if (cancelled) return;
        setStatus("scanning");
        lastDecodedRef.current = null;
        if (!deviceId) {
          const available = (await navigator.mediaDevices.enumerateDevices())
            .filter((device) => device.kind === "videoinput")
            .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Camera ${index + 1}` }));
          if (!cancelled) setDevices(available);
        }
        frameRef.current = requestAnimationFrame(scanFrame);
      } catch (reason) {
        window.clearTimeout(startTimer);
        if (cancelled) return;
        stopStream();
        const name = reason instanceof DOMException ? reason.name : "";
        setStatus(name === "NotAllowedError" || name === "SecurityError" || name === "NotReadableError" ? "denied" : "unavailable");
      }
    }

    void start();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [deviceId, attempt]);

  const currentDevice = devices.findIndex((device) => device.deviceId === deviceId);

  function switchCamera() {
    if (devices.length < 2) return;
    const next = devices[(Math.max(0, currentDevice) + 1) % devices.length];
    if (next) setDeviceId(next.deviceId);
  }

  return (
    <div className="qr-scanner">
      <div className="qr-scanner__stage">
        <video
          ref={videoRef}
          className="qr-scanner__video"
          playsInline
          muted
          autoPlay
          aria-label="Camera preview for QR scanning"
        />
        <div className="qr-scanner__frame" aria-hidden="true">
          <span /><span /><span /><span />
        </div>
        {status !== "scanning" ? (
          <div className="qr-scanner__status" role="status">
            {status === "starting" ? (
              <Camera size={26} aria-hidden="true" />
            ) : status === "denied" ? (
              <CameraOff size={26} aria-hidden="true" />
            ) : (
              <VideoOff size={26} aria-hidden="true" />
            )}
            <p>{detail ?? STATUS_MESSAGE[status]}</p>
            {status !== "starting" ? (
              <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => setAttempt((value) => value + 1)}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="qr-scanner__hint">
        <p>Point the camera at the FERON label on the machine. Hold the device steady and keep the whole code inside the frame.</p>
        {devices.length > 1 ? (
          <Button variant="ghost" size="sm" leadingIcon={<RefreshCw size={14} aria-hidden="true" />} onClick={switchCamera}>
            Switch camera ({Math.max(1, currentDevice + 1)}/{devices.length})
          </Button>
        ) : null}
      </div>
    </div>
  );
}
