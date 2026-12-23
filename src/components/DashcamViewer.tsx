import { useEffect, useState } from 'react';
import type { FramePreloader } from '../engine/imageryProvider';

interface DashcamViewerProps {
  photoId: string;
  imageUrl: string;
  fallbackUrl?: string;
  isPlaying: boolean;
  speed: number;
  preloader: FramePreloader;
  onImageReady?: () => void;
  onImageFailed?: (photoId: string) => void;
}

/**
 * Double-buffered crossfade viewer for standard dashcam (PLANE) street-level imagery.
 * Automatically retries fallbackUrl on CDN errors and signals parent to fall back
 * cleanly to 3D Follow-Cam if both fail (zero black frames).
 */
export function DashcamViewer({
  photoId,
  imageUrl,
  fallbackUrl,
  isPlaying,
  speed,
  preloader,
  onImageReady,
  onImageFailed,
}: DashcamViewerProps) {
  const [slotA, setSlotA] = useState<string>('');
  const [slotB, setSlotB] = useState<string>('');
  const [activeSlot, setActiveSlot] = useState<'A' | 'B'>('A');
  const [motionKey, setMotionKey] = useState(0);

  useEffect(() => {
    if (!imageUrl) return;
    const currentVisible = activeSlot === 'A' ? slotA : slotB;
    if (currentVisible === imageUrl) return;

    let cancelled = false;
    const promote = (url: string) => {
      if (cancelled) return;
      if (activeSlot === 'A') {
        setSlotB(url);
        setActiveSlot('B');
      } else {
        setSlotA(url);
        setActiveSlot('A');
      }
      setMotionKey((k) => k + 1);
      onImageReady?.();
    };

    const loadUrl = (url: string, allowFallback: boolean) => {
      const cached = preloader.getLoaded(url);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        promote(cached.src || url);
        return;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => promote(url);
      img.onerror = () => {
        if (cancelled) return;
        if (allowFallback && fallbackUrl && fallbackUrl !== url) {
          loadUrl(fallbackUrl, false);
        } else {
          onImageFailed?.(photoId);
        }
      };
      img.src = url;
    };

    loadUrl(imageUrl, true);

    return () => {
      cancelled = true;
    };
  }, [photoId, imageUrl, fallbackUrl, activeSlot, slotA, slotB, preloader, onImageReady, onImageFailed]);

  const activeUrl = activeSlot === 'A' ? slotA : slotB;
  const zoomDurationMs = Math.max(260, Math.round(1150 / Math.max(0.5, speed)));

  return (
    <div className="dashcam-stage" aria-label="Pemutar Foto Jalan Dashcam">
      {activeUrl && (
        <img
          src={activeUrl}
          alt=""
          aria-hidden="true"
          className="dashcam-backdrop"
          crossOrigin="anonymous"
        />
      )}

      {slotA && (
        <img
          key={`A-${activeSlot === 'A' ? motionKey : 'idle'}`}
          src={slotA}
          alt="Tampilan jalan"
          crossOrigin="anonymous"
          className={`dashcam-frame ${activeSlot === 'A' ? 'is-active' : ''} ${
            isPlaying && activeSlot === 'A' ? 'is-moving' : ''
          }`}
          style={{ animationDuration: `${zoomDurationMs}ms` }}
        />
      )}

      {slotB && (
        <img
          key={`B-${activeSlot === 'B' ? motionKey : 'idle'}`}
          src={slotB}
          alt="Tampilan jalan"
          crossOrigin="anonymous"
          className={`dashcam-frame ${activeSlot === 'B' ? 'is-active' : ''} ${
            isPlaying && activeSlot === 'B' ? 'is-moving' : ''
          }`}
          style={{ animationDuration: `${zoomDurationMs}ms` }}
        />
      )}
    </div>
  );
}
