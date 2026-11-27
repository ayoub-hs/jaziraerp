import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, Flashlight, X } from 'lucide-react';
import { playBeep } from '../../utils/audio.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface PosCameraScannerProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (barcode: string) => void;
}

/** Camera barcode scanner with a manual-entry fallback. */
export const PosCameraScanner: React.FC<PosCameraScannerProps> = ({ isOpen, onClose, onScan }) => {
  useModalScanPause(isOpen);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanningRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (isOpen) void start();
    else stop();
    return () => stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const stop = () => {
    scanningRef.current = false;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    setTorch(false);
  };

  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as any;
      setHasTorch(Boolean(capabilities && 'torch' in capabilities));
      scanningRef.current = true;
      void scanFrame();
    } catch (err: any) {
      setError(err?.message || 'Accès à la caméra refusé ou caméra introuvable.');
    }
  };

  const scanFrame = async () => {
    if (!scanningRef.current || !videoRef.current) return;
    const video = videoRef.current;
    if (video.readyState === video.HAVE_ENOUGH_DATA && 'BarcodeDetector' in window) {
      try {
        const detector = new (window as any).BarcodeDetector({
          formats: ['code_128', 'ean_13', 'ean_8', 'qr_code', 'upc_a']
        });
        const codes = await detector.detect(video);
        if (codes.length > 0 && scanningRef.current) {
          const raw = codes[0].rawValue;
          if (raw) {
            playBeep();
            onScan(String(raw));
            onClose();
            return;
          }
        }
      } catch {
        // Frame drops and detector errors are ignored; the next frame retries.
      }
    }
    if (scanningRef.current) requestAnimationFrame(() => void scanFrame());
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await (track as any).applyConstraints({ advanced: [{ torch: !torch }] });
      setTorch(prev => !prev);
    } catch {
      // Torch is best-effort.
    }
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-2 sm:p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Scanner le code-barres" className="bg-surface-container text-on-surface rounded-2xl max-w-sm w-full max-h-[95dvh] overflow-hidden flex flex-col border border-surface-container-highest/60">
        <div className="p-3 flex items-center justify-between border-b border-surface-container-highest/60">
          <span className="flex items-center gap-2 font-bold text-sm"><Camera className="w-5 h-5 text-primary" /> Scanner le code-barres</span>
          <div className="flex items-center gap-1">
            {hasTorch && (
              <button type="button" onClick={() => void toggleTorch()} aria-label="Lampe" className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center ${torch ? 'bg-warning text-on-warning' : 'bg-surface-container-high text-on-surface-variant'}`}>
                <Flashlight className="w-4 h-4" />
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className="relative bg-black flex-1 min-h-[200px] flex items-center justify-center overflow-hidden">
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
          <div className="absolute inset-x-8 inset-y-16 border-2 border-dashed border-primary/80 rounded-2xl pointer-events-none flex flex-col justify-center items-center">
            <div className="w-full h-0.5 bg-error animate-pulse" />
            <span className="text-[10px] font-bold text-white bg-black/60 px-2 py-0.5 rounded mt-4">Aligner le code-barres</span>
          </div>
          {error && (
            <div className="absolute inset-4 rounded-2xl bg-surface-container/95 p-4 flex flex-col items-center justify-center text-center gap-2">
              <AlertCircle className="w-8 h-8 text-error" />
              <p className="text-xs font-semibold text-on-surface-variant">{error}</p>
            </div>
          )}
        </div>
        <form
          onSubmit={event => {
            event.preventDefault();
            const value = manualCode.trim();
            if (!value) return;
            playBeep();
            onScan(value);
            onClose();
          }}
          className="p-3 border-t border-surface-container-highest/60 flex gap-2"
        >
          <input
            aria-label="Code-barres manuel"
            value={manualCode}
            onChange={event => setManualCode(event.target.value)}
            placeholder="Saisir le code manuellement…"
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm"
          />
          <button type="submit" className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold text-sm">Valider</button>
        </form>
      </div>
    </div>
  );
};
