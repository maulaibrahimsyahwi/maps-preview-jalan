import { useEffect, useRef, useState } from 'react';
import {
  loadGoogleStreetViewLibrary,
  onGoogleAuthFailure,
  type GooglePanoramaInstance,
} from '../engine/googleStreetView';

interface GoogleStreetViewPlayerProps {
  apiKey: string;
  panoId: string;
  targetBearing: number;
  isFreeLook: boolean;
  onEnterFreeLook: () => void;
  onAuthError: (message: string) => void;
}

/**
 * Wraps ONE single official `google.maps.StreetViewPanorama` instance for the entire session.
 * Navigating along the route calls `setPano` + `setPov` on the same object, which counts as
 * only 1 billable Dynamic Street View instantiation (5,000 free/month) and stays 100% ToS-compliant.
 */
export function GoogleStreetViewPlayer({
  apiKey,
  panoId,
  targetBearing,
  isFreeLook,
  onEnterFreeLook,
  onAuthError,
}: GoogleStreetViewPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panoRef = useRef<GooglePanoramaInstance | null>(null);
  const lastPanoIdRef = useRef<string>('');
  const [ready, setReady] = useState(false);

  const callbacksRef = useRef({ onEnterFreeLook, onAuthError, isFreeLook });
  callbacksRef.current = { onEnterFreeLook, onAuthError, isFreeLook };

  // Mount single StreetViewPanorama instance per apiKey
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !apiKey.trim()) return;

    let cancelled = false;
    const unsubAuth = onGoogleAuthFailure(() => {
      if (!cancelled) {
        callbacksRef.current.onAuthError(
          'Google Maps API Key ditolak (cek billing/izin Maps JavaScript API & domain referrer). Beralih otomatis ke mode Gratis.',
        );
      }
    });

    loadGoogleStreetViewLibrary(apiKey)
      .then((lib) => {
        if (cancelled || !containerRef.current) return;
        const instance = new lib.StreetViewPanorama(containerRef.current, {
          addressControl: false,
          linksControl: false,
          panControl: false,
          enableCloseButton: false,
          fullscreenControl: false,
          motionTracking: false,
          motionTrackingControl: false,
          zoomControl: false,
          showRoadLabels: true,
          clickToGo: false,
          disableDefaultUI: true,
        });
        panoRef.current = instance;
        lastPanoIdRef.current = '';
        setReady(true);
      })
      .catch((err: Error) => {
        if (!cancelled) {
          callbacksRef.current.onAuthError(
            err.message || 'Gagal memuat Google Street View. Beralih ke mode Gratis.',
          );
        }
      });

    return () => {
      cancelled = true;
      unsubAuth();
      panoRef.current = null;
      lastPanoIdRef.current = '';
      setReady(false);
    };
  }, [apiKey]);

  // Detect user drag inside Google Street View container -> enter Free Look mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let dragging = false;
    let startX = 0;
    let startY = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        if (!callbacksRef.current.isFreeLook) {
          callbacksRef.current.onEnterFreeLook();
        }
      }
    };
    const onUp = () => {
      dragging = false;
    };

    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove, true);
    el.addEventListener('pointerup', onUp, true);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointermove', onMove, true);
      el.removeEventListener('pointerup', onUp, true);
    };
  }, []);

  // Step panorama & road heading smoothly whenever frame changes
  useEffect(() => {
    const instance = panoRef.current;
    if (!ready || !instance || !panoId) return;

    if (lastPanoIdRef.current !== panoId) {
      lastPanoIdRef.current = panoId;
      instance.setPano(panoId);
    }

    if (!isFreeLook) {
      instance.setPov({
        heading: ((targetBearing % 360) + 360) % 360,
        pitch: 1.5,
      });
    }
  }, [ready, panoId, targetBearing, isFreeLook]);

  return (
    <div
      ref={containerRef}
      id="google-streetview-stage"
      className="google-sv-canvas"
      aria-label="Pemutar Google Street View 360 Derajat"
    />
  );
}
