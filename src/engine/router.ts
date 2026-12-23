import { resampleRoutePath } from './geometry';
import type { ComputedRoute, LatLng, RouteStep, TravelMode } from './types';

interface OsrmManeuver {
  type: string;
  modifier?: string;
  location: [number, number];
  bearing_after?: number;
  exit?: number;
}

interface OsrmStep {
  name: string;
  ref?: string;
  distance: number;
  duration: number;
  maneuver: OsrmManeuver;
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  legs: Array<{
    summary: string;
    distance: number;
    duration: number;
    steps: OsrmStep[];
  }>;
}

interface OsrmResponse {
  code: string;
  message?: string;
  routes?: OsrmRoute[];
}

function translateModifier(modifier?: string): string {
  switch (modifier) {
    case 'left':
      return 'kiri';
    case 'right':
      return 'kanan';
    case 'slight left':
      return 'agak ke kiri';
    case 'slight right':
      return 'agak ke kanan';
    case 'sharp left':
      return 'tajam ke kiri';
    case 'sharp right':
      return 'tajam ke kanan';
    case 'uturn':
      return 'putar balik';
    case 'straight':
    default:
      return 'lurus';
  }
}

function buildIndonesianInstruction(step: OsrmStep): { text: string; isMajorTurn: boolean } {
  const { type, modifier, exit } = step.maneuver;
  const road = step.name?.trim() || step.ref?.trim() || '';
  const roadSuffix = road ? ` ke ${road}` : '';
  const roadOn = road ? ` di ${road}` : '';
  const dir = translateModifier(modifier);

  switch (type) {
    case 'depart':
      return {
        text: road ? `Mulai perjalanan di ${road}` : 'Mulai perjalanan mengikuti rute',
        isMajorTurn: false,
      };
    case 'arrive':
      return {
        text: road ? `Tiba di tujuan (${road})` : 'Anda telah tiba di tujuan',
        isMajorTurn: false,
      };
    case 'turn':
    case 'end of road':
      if (modifier === 'uturn') {
        return { text: `Putar balik${roadSuffix}`, isMajorTurn: true };
      }
      if (modifier === 'straight') {
        return { text: `Lurus terus${roadSuffix}`, isMajorTurn: false };
      }
      return {
        text: `Belok ${dir}${roadSuffix}`,
        isMajorTurn: true,
      };
    case 'fork':
      return {
        text: `Ambil jalur ${dir}${roadSuffix}`,
        isMajorTurn: true,
      };
    case 'off ramp':
      return {
        text: `Keluar jalur ${dir}${roadSuffix}`,
        isMajorTurn: true,
      };
    case 'on ramp':
      return {
        text: `Masuk jalur ${dir}${roadSuffix}`,
        isMajorTurn: true,
      };
    case 'merge':
      return {
        text: `Gabung ke jalur ${dir}${roadSuffix}`,
        isMajorTurn: true,
      };
    case 'roundabout':
    case 'rotary': {
      const exitLabel = exit ? `keluaran ke-${exit}` : 'keluaran bundaran';
      return {
        text: `Di bundaran, ambil ${exitLabel}${roadSuffix}`,
        isMajorTurn: true,
      };
    }
    case 'new name':
      return {
        text: road ? `Lanjut ke ${road}` : 'Lurus mengikuti jalan',
        isMajorTurn: false,
      };
    case 'continue':
    default:
      if (modifier && modifier !== 'straight') {
        return { text: `Tetap ${dir}${roadOn}`, isMajorTurn: false };
      }
      return { text: `Lurus terus${roadOn}`, isMajorTurn: false };
  }
}

function getEndpointsForMode(mode: TravelMode): string[] {
  // FOSSGIS provides distinct real routing profiles worldwide (car, bike/shortcut, foot),
  // with official OSRM demo server as automatic fallback.
  if (mode === 'bike') {
    return [
      'https://routing.openstreetmap.de/routed-bike/route/v1/driving',
      'https://router.project-osrm.org/route/v1/driving',
    ];
  }
  if (mode === 'foot') {
    return [
      'https://routing.openstreetmap.de/routed-foot/route/v1/driving',
      'https://router.project-osrm.org/route/v1/driving',
    ];
  }
  return [
    'https://routing.openstreetmap.de/routed-car/route/v1/driving',
    'https://router.project-osrm.org/route/v1/driving',
  ];
}

export async function computeFastestRoutes(
  origin: LatLng,
  destination: LatLng,
  mode: TravelMode,
  signal?: AbortSignal,
): Promise<ComputedRoute[]> {
  const coordStr = `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${destination.lng.toFixed(6)},${destination.lat.toFixed(6)}`;
  const query = 'overview=full&geometries=geojson&steps=true&alternatives=true';

  const endpoints = getEndpointsForMode(mode);
  let lastError: Error | null = null;

  for (const base of endpoints) {
    try {
      const res = await fetch(`${base}/${coordStr}?${query}`, { signal });
      if (!res.ok) {
        lastError = new Error(`Routing server error (HTTP ${res.status})`);
        continue;
      }

      const data = (await res.json()) as OsrmResponse;
      if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
        lastError = new Error(data.message || 'Rute tidak ditemukan di antara dua titik tersebut.');
        continue;
      }

      // Sort fastest first
      const sorted = [...data.routes].sort((a, b) => a.duration - b.duration);

      return sorted.slice(0, 3).map((route, idx) => {
        const leg = route.legs[0];
        let runningDist = 0;
        const steps: RouteStep[] = (leg?.steps ?? []).map((step, sIdx) => {
          const { text, isMajorTurn } = buildIndonesianInstruction(step);
          const item: RouteStep = {
            index: sIdx,
            maneuverType: step.maneuver.type,
            modifier: step.maneuver.modifier,
            instruction: text,
            streetName: step.name?.trim() || step.ref?.trim() || 'Jalan tanpa nama',
            distanceMeters: step.distance,
            durationSeconds: step.duration,
            location: {
              lat: step.maneuver.location[1],
              lng: step.maneuver.location[0],
            },
            startDistMeters: runningDist,
            bearingAfter: step.maneuver.bearing_after ?? 0,
            isMajorTurn,
          };
          runningDist += step.distance;
          return item;
        });

        const sampledPoints = resampleRoutePath(route.geometry.coordinates, steps);

        return {
          id: `route-${idx}-${Math.round(route.distance)}`,
          index: idx,
          summary: leg?.summary?.trim() || (idx === 0 ? 'Rute Tercepat' : `Rute Alternatif ${idx}`),
          distanceMeters: route.distance,
          durationSeconds: route.duration,
          coordinates: route.geometry.coordinates,
          steps,
          sampledPoints,
        };
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      lastError = err as Error;
    }
  }

  throw lastError ?? new Error('Gagal menghitung rute. Periksa koneksi internet Anda.');
}
