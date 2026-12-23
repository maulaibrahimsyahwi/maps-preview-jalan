import { haversineMeters } from './geometry';
import type { LatLng, PlaceResult } from './types';

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const ARCGIS_GEOCODE =
  'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';

const searchCache = new Map<string, PlaceResult[]>();

/**
 * Supports pasting raw coordinates (e.g. "-6.1574, 106.9085")
 * or Google Maps URLs containing @lat,lng or ?q=lat,lng
 */
export function parseDirectCoordinates(query: string): PlaceResult | null {
  const trimmed = query.trim();

  const rawMatch = trimmed.match(/^(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)$/);
  if (rawMatch) {
    const lat = Number(rawMatch[1]);
    const lng = Number(rawMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return {
        id: `coord-${lat.toFixed(6)}-${lng.toFixed(6)}`,
        shortName: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        subtitle: 'Koordinat langsung',
        displayName: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        lat,
        lng,
      };
    }
  }

  const gmapsMatch =
    trimmed.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) ??
    trimmed.match(/[?&](?:q|ll|destination)=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) ??
    trimmed.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);

  if (gmapsMatch) {
    const lat = Number(gmapsMatch[1]);
    const lng = Number(gmapsMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return {
        id: `gmaps-${lat.toFixed(6)}-${lng.toFixed(6)}`,
        shortName: `Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        subtitle: 'Koordinat dari tautan peta',
        displayName: `Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        lat,
        lng,
      };
    }
  }

  return null;
}

interface NominatimItem {
  place_id: number;
  display_name: string;
  name?: string;
  lat: string;
  lon: string;
  importance?: number;
  address?: {
    country?: string;
  };
}

interface ArcGisCandidate {
  address: string;
  score: number;
  location: { x: number; y: number };
  attributes?: {
    PlaceName?: string;
    Place_addr?: string;
    City?: string;
    Region?: string;
    CntryName?: string;
  };
}

function mapNominatimToPlace(item: NominatimItem): PlaceResult {
  const parts = item.display_name.split(',').map((s) => s.trim());
  const shortName = item.name?.trim() || parts[0] || item.display_name;
  const subtitle = parts.slice(1, 4).join(', ') || item.address?.country || '';

  return {
    id: `nom-${item.place_id}`,
    shortName,
    subtitle,
    displayName: item.display_name,
    lat: Number(item.lat),
    lng: Number(item.lon),
  };
}

function mapArcGisToPlace(c: ArcGisCandidate, idx: number): PlaceResult {
  const placeName = c.attributes?.PlaceName?.trim() || c.address;
  const addrParts = [
    c.attributes?.Place_addr,
    c.attributes?.City,
    c.attributes?.Region,
    c.attributes?.CntryName,
  ]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s));

  const subtitle = addrParts.slice(0, 3).join(', ') || c.address;

  return {
    id: `arc-${idx}-${c.location.y.toFixed(5)}-${c.location.x.toFixed(5)}`,
    shortName: placeName,
    subtitle: subtitle === placeName ? '' : subtitle,
    displayName: subtitle ? `${placeName}, ${subtitle}` : placeName,
    lat: c.location.y,
    lng: c.location.x,
  };
}

async function queryArcGis(
  query: string,
  biasCenter: LatLng | undefined,
  signal: AbortSignal | undefined,
): Promise<Array<{ place: PlaceResult; baseScore: number }>> {
  try {
    const params = new URLSearchParams({
      SingleLine: query,
      f: 'json',
      maxLocations: '6',
      outFields: 'PlaceName,Place_addr,City,Region,CntryName',
      langCode: 'ID',
    });
    if (biasCenter) {
      params.set('location', `${biasCenter.lng.toFixed(5)},${biasCenter.lat.toFixed(5)}`);
    }
    const res = await fetch(`${ARCGIS_GEOCODE}?${params.toString()}`, { signal });
    if (!res.ok) return [];
    const data = (await res.json()) as { candidates?: ArcGisCandidate[] };
    return (data.candidates ?? [])
      .filter((c) => c.score >= 70 && Number.isFinite(c.location?.x) && Number.isFinite(c.location?.y))
      .map((c, idx) => ({
        place: mapArcGisToPlace(c, idx),
        baseScore: c.score * 0.7,
      }));
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return [];
  }
}

async function queryNominatim(
  query: string,
  biasCenter: LatLng | undefined,
  signal: AbortSignal | undefined,
): Promise<Array<{ place: PlaceResult; baseScore: number }>> {
  try {
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '6',
      'accept-language': 'id,en',
    });
    if (biasCenter) {
      const span = 0.55;
      params.set(
        'viewbox',
        `${biasCenter.lng - span},${biasCenter.lat + span},${biasCenter.lng + span},${biasCenter.lat - span}`,
      );
      params.set('bounded', '0');
    }
    const res = await fetch(`${NOMINATIM_BASE}/search?${params.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as NominatimItem[];
    return data.map((item) => ({
      place: mapNominatimToPlace(item),
      baseScore: 52 + (item.importance ?? 0.2) * 35,
    }));
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return [];
  }
}

/**
 * Worldwide free place search combining ArcGIS public POI geocoder + OSM Nominatim,
 * ranked by exact/substring name match, POI score, and soft proximity to map viewport.
 */
export async function searchPlaces(
  query: string,
  options?: { signal?: AbortSignal; biasCenter?: LatLng },
): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const direct = parseDirectCoordinates(trimmed);
  if (direct) return [direct];

  const cacheKey = `${trimmed.toLowerCase()}@${options?.biasCenter ? `${options.biasCenter.lat.toFixed(1)},${options.biasCenter.lng.toFixed(1)}` : 'global'}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey)!;
  }

  const [arcItems, nomItems] = await Promise.all([
    queryArcGis(trimmed, options?.biasCenter, options?.signal),
    queryNominatim(trimmed, options?.biasCenter, options?.signal),
  ]);

  const lowerQ = trimmed.toLowerCase();
  const combined = [...arcItems, ...nomItems].map(({ place, baseScore }) => {
    const lowerName = place.shortName.toLowerCase();
    const lowerFull = place.displayName.toLowerCase();
    let score = baseScore;

    if (lowerName === lowerQ) score += 45;
    else if (lowerName.startsWith(lowerQ)) score += 30;
    else if (lowerName.includes(lowerQ)) score += 20;
    else if (lowerFull.includes(lowerQ)) score += 8;

    // Gentle proximity tie-breaker without blocking global searches
    if (options?.biasCenter) {
      const km = haversineMeters(options.biasCenter, place) / 1000;
      if (km < 30) score += 18;
      else if (km < 120) score += 8;
    }

    return { place, score };
  });

  combined.sort((a, b) => b.score - a.score);

  // Deduplicate nearby identical places (< 120m apart with similar name)
  const unique: PlaceResult[] = [];
  for (const item of combined) {
    const isDup = unique.some(
      (existing) =>
        haversineMeters(existing, item.place) < 120 &&
        existing.shortName.toLowerCase() === item.place.shortName.toLowerCase(),
    );
    if (!isDup) unique.push(item.place);
    if (unique.length >= 6) break;
  }

  if (unique.length > 0) {
    searchCache.set(cacheKey, unique);
  }
  return unique;
}

export async function reverseGeocode(pos: LatLng): Promise<PlaceResult> {
  const fallback: PlaceResult = {
    id: `pin-${pos.lat.toFixed(6)}-${pos.lng.toFixed(6)}`,
    shortName: `Titik (${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)})`,
    subtitle: 'Dipilih dari peta',
    displayName: `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`,
    lat: pos.lat,
    lng: pos.lng,
  };

  try {
    const params = new URLSearchParams({
      lat: String(pos.lat),
      lon: String(pos.lng),
      format: 'jsonv2',
      addressdetails: '1',
      zoom: '18',
      'accept-language': 'id,en',
    });

    const res = await fetch(`${NOMINATIM_BASE}/reverse?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return fallback;

    const item = (await res.json()) as NominatimItem;
    if (!item || !item.display_name) return fallback;
    return {
      ...mapNominatimToPlace(item),
      lat: pos.lat,
      lng: pos.lng,
    };
  } catch {
    return fallback;
  }
}

/** Quick starter routes across Indonesia so users can test immediately, in addition to searching anywhere worldwide */
export const QUICK_PRESETS: Array<{
  label: string;
  region: string;
  origin: PlaceResult;
  destination: PlaceResult;
}> = [
  {
    label: 'MKG → Sunter Mall',
    region: 'Jakarta Utara',
    origin: {
      id: 'preset-mkg',
      shortName: 'Summarecon Mall Kelapa Gading',
      subtitle: 'Kelapa Gading, Jakarta Utara',
      displayName: 'Summarecon Mall Kelapa Gading, Kelapa Gading, Jakarta Utara',
      lat: -6.1574,
      lng: 106.9084,
    },
    destination: {
      id: 'preset-sunter',
      shortName: 'Sunter Mall',
      subtitle: 'Sunter Agung, Jakarta Utara',
      displayName: 'Sunter Mall, Sunter Agung, Tanjung Priok, Jakarta Utara',
      lat: -6.1383,
      lng: 106.8712,
    },
  },
  {
    label: 'Monas → Bundaran HI',
    region: 'Jakarta Pusat',
    origin: {
      id: 'preset-monas',
      shortName: 'Monumen Nasional (Monas)',
      subtitle: 'Gambir, Jakarta Pusat',
      displayName: 'Monumen Nasional, Gambir, Jakarta Pusat',
      lat: -6.1754,
      lng: 106.8272,
    },
    destination: {
      id: 'preset-hi',
      shortName: 'Bundaran HI',
      subtitle: 'Menteng, Jakarta Pusat',
      displayName: 'Bundaran Hotel Indonesia, Menteng, Jakarta Pusat',
      lat: -6.195,
      lng: 106.823,
    },
  },
  {
    label: 'Jl. Braga → Gedung Sate',
    region: 'Bandung',
    origin: {
      id: 'preset-braga',
      shortName: 'Jalan Braga',
      subtitle: 'Sumur Bandung, Bandung',
      displayName: 'Jalan Braga, Sumur Bandung, Kota Bandung',
      lat: -6.9178,
      lng: 107.6095,
    },
    destination: {
      id: 'preset-gsate',
      shortName: 'Gedung Sate',
      subtitle: 'Bandung Wetan, Bandung',
      displayName: 'Gedung Sate, Citarum, Bandung Wetan, Kota Bandung',
      lat: -6.9025,
      lng: 107.6188,
    },
  },
  {
    label: 'Tugu Jogja → Malioboro',
    region: 'Yogyakarta',
    origin: {
      id: 'preset-tugu',
      shortName: 'Tugu Yogyakarta',
      subtitle: 'Jetis, Yogyakarta',
      displayName: 'Tugu Yogyakarta, Gowongan, Jetis, Kota Yogyakarta',
      lat: -7.7829,
      lng: 110.367,
    },
    destination: {
      id: 'preset-malioboro',
      shortName: 'Jalan Malioboro',
      subtitle: 'Gedongtengen, Yogyakarta',
      displayName: 'Jalan Malioboro, Sosromenduran, Yogyakarta',
      lat: -7.7926,
      lng: 110.3658,
    },
  },
];
