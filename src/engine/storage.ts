import type { AppSettings, FavoriteRoute, PlaceResult, TravelMode } from './types';

const FAVORITES_KEY = 'jalanview:favorites:v1';
const SETTINGS_KEY = 'jalanview:settings:v1';

export function loadFavorites(): FavoriteRoute[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FavoriteRoute[]) : [];
  } catch {
    return [];
  }
}

export function saveFavorites(items: FavoriteRoute[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSettings(): AppSettings {
  const defaults: AppSettings = {
    provider: 'free',
    googleMapsApiKey: '',
    mapillaryToken: '',
    prefer360: true,
    imageQuality: 'fast',
    fallbackBasemap: 'satellite',
  };

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const googleKey =
      typeof parsed.googleMapsApiKey === 'string' ? parsed.googleMapsApiKey.trim() : '';
    const provider =
      parsed.provider === 'google' && googleKey.length > 10 ? 'google' : 'free';
    return {
      provider,
      googleMapsApiKey: googleKey,
      mapillaryToken: typeof parsed.mapillaryToken === 'string' ? parsed.mapillaryToken : '',
      prefer360: typeof parsed.prefer360 === 'boolean' ? parsed.prefer360 : true,
      imageQuality: parsed.imageQuality === 'hd' ? 'hd' : 'fast',
      fallbackBasemap: parsed.fallbackBasemap === 'vector3d' ? 'vector3d' : 'satellite',
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildShareUrl(
  origin: PlaceResult,
  destination: PlaceResult,
  mode: TravelMode,
): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('from', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
  url.searchParams.set('to', `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`);
  url.searchParams.set('fn', origin.shortName);
  url.searchParams.set('tn', destination.shortName);
  url.searchParams.set('mode', mode);
  return url.toString();
}

export function parseShareUrl(): {
  origin: PlaceResult;
  destination: PlaceResult;
  mode: TravelMode;
} | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromRaw = params.get('from');
    const toRaw = params.get('to');
    if (!fromRaw || !toRaw) return null;

    const [fLat, fLng] = fromRaw.split(',').map(Number);
    const [tLat, tLng] = toRaw.split(',').map(Number);
    if (![fLat, fLng, tLat, tLng].every((v) => Number.isFinite(v))) return null;

    const fromName = params.get('fn')?.trim() || `${fLat.toFixed(4)}, ${fLng.toFixed(4)}`;
    const toName = params.get('tn')?.trim() || `${tLat.toFixed(4)}, ${tLng.toFixed(4)}`;
    const rawMode = params.get('mode');
    const mode: TravelMode =
      rawMode === 'bike' || rawMode === 'foot' || rawMode === 'driving' ? rawMode : 'driving';

    return {
      origin: {
        id: `url-from-${fLat}-${fLng}`,
        shortName: fromName,
        subtitle: 'Dari tautan rute',
        displayName: fromName,
        lat: fLat,
        lng: fLng,
      },
      destination: {
        id: `url-to-${tLat}-${tLng}`,
        shortName: toName,
        subtitle: 'Dari tautan rute',
        displayName: toName,
        lat: tLat,
        lng: tLng,
      },
      mode,
    };
  } catch {
    return null;
  }
}
