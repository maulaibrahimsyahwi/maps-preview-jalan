import type {
  GooglePanoInfo,
  ImageryResolutionStats,
  PlaybackFrame,
  SampledRoutePoint,
} from './types';

export interface GoogleStreetViewLibrary {
  StreetViewPanorama: new (
    container: HTMLElement,
    opts?: Record<string, unknown>,
  ) => GooglePanoramaInstance;
  StreetViewService: new () => GoogleStreetViewServiceInstance;
  StreetViewPreference: { NEAREST: string; BEST: string };
  StreetViewSource: { OUTDOOR: string; DEFAULT: string };
}

export interface GooglePanoramaInstance {
  setPano: (pano: string) => void;
  setPov: (pov: { heading: number; pitch: number }) => void;
  getPov: () => { heading: number; pitch: number };
  setZoom: (zoom: number) => void;
  setVisible: (visible: boolean) => void;
  addListener: (event: string, cb: () => void) => { remove: () => void };
}

interface GoogleStreetViewServiceResponse {
  data: {
    location?: {
      pano?: string;
      latLng?: { lat: () => number; lng: () => number };
    };
    imageDate?: string;
  };
}

interface GoogleStreetViewServiceInstance {
  getPanorama: (request: {
    location: { lat: number; lng: number };
    radius?: number;
    preference?: string;
    source?: string;
  }) => Promise<GoogleStreetViewServiceResponse>;
}

interface GoogleMapsGlobal {
  maps?: {
    importLibrary?: (name: string) => Promise<unknown>;
  };
}

declare global {
  interface Window {
    google?: GoogleMapsGlobal;
    gm_authFailure?: () => void;
  }
}

let loadedKey: string | null = null;
let loadPromise: Promise<GoogleStreetViewLibrary> | null = null;
const authFailureListeners = new Set<() => void>();

export function onGoogleAuthFailure(cb: () => void): () => void {
  authFailureListeners.add(cb);
  return () => authFailureListeners.delete(cb);
}

/**
 * Generates an official, 100% FREE Google Maps Street View URL at the exact
 * coordinate and road-facing compass heading — requires NO API key!
 */
export function buildGoogleStreetViewDeepLink(
  lat: number,
  lng: number,
  heading: number,
): string {
  const normalizedHeading = Math.round(((heading % 360) + 360) % 360);
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}&heading=${normalizedHeading}&pitch=0&fov=80`;
}

/**
 * Dynamically loads the official Google Maps JavaScript API (`streetView` library)
 * only when the user explicitly enables Google Street View with their own API key.
 */
export async function loadGoogleStreetViewLibrary(
  apiKey: string,
): Promise<GoogleStreetViewLibrary> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Google Maps API Key belum diisi.');
  }

  // If user changed key, remove old script and reload cleanly
  if (loadedKey && loadedKey !== cleanKey) {
    const existing = document.getElementById('jalanview-gmaps-script');
    existing?.remove();
    delete window.google;
    loadedKey = null;
    loadPromise = null;
  }

  if (loadPromise) return loadPromise;

  window.gm_authFailure = () => {
    for (const cb of authFailureListeners) cb();
  };

  loadPromise = new Promise<GoogleStreetViewLibrary>((resolve, reject) => {
    const finishImport = async () => {
      try {
        if (!window.google?.maps?.importLibrary) {
          throw new Error('Google Maps JS API tidak merespons. Periksa API Key Anda.');
        }
        const lib = (await window.google.maps.importLibrary(
          'streetView',
        )) as GoogleStreetViewLibrary;
        if (!lib?.StreetViewPanorama || !lib?.StreetViewService) {
          throw new Error('Library Street View tidak tersedia untuk API Key ini.');
        }
        loadedKey = cleanKey;
        resolve(lib);
      } catch (err) {
        loadPromise = null;
        reject(err);
      }
    };

    if (window.google?.maps?.importLibrary && loadedKey === cleanKey) {
      finishImport();
      return;
    }

    const script = document.createElement('script');
    script.id = 'jalanview-gmaps-script';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(cleanKey)}&v=weekly&loading=async`;
    script.onload = () => {
      // Wait a micro-tick for google.maps.importLibrary bootstrap to attach
      window.setTimeout(finishImport, 40);
    };
    script.onerror = () => {
      loadPromise = null;
      reject(new Error('Gagal memuat Google Maps JS API. Periksa koneksi atau API Key.'));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}

export interface ResolveGoogleRouteOptions {
  apiKey: string;
  sampledPoints: SampledRoutePoint[];
  signal: AbortSignal;
  onUpdate: (frames: PlaybackFrame[], stats: ImageryResolutionStats) => void;
  onError: (message: string) => void;
}

/**
 * Resolves Google Street View `panoId` metadata along the route in progressive parallel batches.
 * Note: `StreetViewService.getPanorama()` metadata lookups are FREE/unlimited on Google Maps Platform,
 * and displaying them in a single `StreetViewPanorama` instance counts as only 1 Dynamic Street View
 * session (out of 5,000 free/month)!
 */
export async function resolveGoogleRoutePanos(
  options: ResolveGoogleRouteOptions,
): Promise<void> {
  const { apiKey, sampledPoints, signal, onUpdate, onError } = options;
  const totalPoints = sampledPoints.length;

  let lib: GoogleStreetViewLibrary;
  try {
    lib = await loadGoogleStreetViewLibrary(apiKey);
  } catch (err) {
    if (!signal.aborted) {
      onError((err as Error).message || 'Gagal memuat Google Street View.');
    }
    return;
  }
  if (signal.aborted) return;

  const svService = new lib.StreetViewService();
  const resolvedMap = new Map<number, GooglePanoInfo | null>();
  let apiCallsUsed = 0;

  const emitProgress = (resolvedUpTo: number, isResolving: boolean, statusMessage: string) => {
    let matchedCount = 0;
    let lastPanoId: string | null = null;

    const frames: PlaybackFrame[] = sampledPoints.map((pt, idx) => {
      const rawPano = resolvedMap.get(idx) ?? null;
      // Avoid repeating identical panoId if we already have it on the immediate previous frame
      // (still keep the pano visible if no newer pano exists nearby so there's no flicker to 3D!)
      const pano = rawPano;
      if (pano) {
        matchedCount++;
        lastPanoId = pano.panoId;
      } else if (lastPanoId && idx < resolvedUpTo) {
        lastPanoId = null;
      }

      return {
        index: idx,
        routePoint: pt,
        photo: null,
        googlePano: pano,
        mode: pano ? 'google-sv' : 'map3d',
        resolved: resolvedMap.has(idx),
      };
    });

    // Deduplicate consecutive identical googlePano frames slightly only when we have dense coverage
    // by keeping every unique pano frame so playback advances briskly down the road!
    const coveragePercent = totalPoints > 0 ? Math.round((matchedCount / totalPoints) * 100) : 0;
    const progressPercent = isResolving
      ? Math.min(98, Math.round(((resolvedUpTo + 1) / Math.max(1, totalPoints)) * 100))
      : 100;

    onUpdate(frames, {
      totalPoints,
      resolvedPoints: resolvedMap.size,
      photoMatchedPoints: matchedCount,
      sphereCount: matchedCount,
      dashcamCount: 0,
      googleCount: matchedCount,
      coveragePercent,
      isResolving,
      progressPercent,
      statusMessage,
      apiCallsUsed,
    });
  };

  emitProgress(0, true, 'Memindai Google Street View di sepanjang rute...');

  const lookupOne = async (pt: SampledRoutePoint): Promise<GooglePanoInfo | null> => {
    const radii = [35, 65];
    for (const radius of radii) {
      if (signal.aborted) return null;
      try {
        apiCallsUsed++;
        const resp = await svService.getPanorama({
          location: { lat: pt.lat, lng: pt.lng },
          radius,
          preference: lib.StreetViewPreference.NEAREST,
          source: lib.StreetViewSource.OUTDOOR,
        });
        const panoId = resp.data?.location?.pano;
        const latLng = resp.data?.location?.latLng;
        if (panoId) {
          return {
            panoId,
            lat: latLng ? latLng.lat() : pt.lat,
            lng: latLng ? latLng.lng() : pt.lng,
            shotDate: resp.data?.imageDate ?? '',
          };
        }
      } catch {
        // ZERO_RESULTS at tight radius -> retry wider radius or return null
      }
    }
    return null;
  };

  // Process in smooth parallel batches of 6 so playback starts within ~0.5s
  const BATCH_SIZE = 6;
  for (let start = 0; start < totalPoints; start += BATCH_SIZE) {
    if (signal.aborted) return;
    const slice = sampledPoints.slice(start, Math.min(totalPoints, start + BATCH_SIZE));
    const batchResults = await Promise.all(slice.map((pt) => lookupOne(pt)));
    if (signal.aborted) return;

    for (let k = 0; k < slice.length; k++) {
      resolvedMap.set(slice[k].index, batchResults[k]);
    }

    const endIdx = Math.min(totalPoints - 1, start + BATCH_SIZE - 1);
    emitProgress(
      endIdx,
      endIdx < totalPoints - 1,
      endIdx < totalPoints - 1
        ? `Memindai Google Street View (${resolvedMap.size}/${totalPoints} titik)...`
        : 'Google Street View siap diputar',
    );
  }

  if (!signal.aborted) {
    emitProgress(totalPoints - 1, false, 'Google Street View siap diputar');
  }
}
