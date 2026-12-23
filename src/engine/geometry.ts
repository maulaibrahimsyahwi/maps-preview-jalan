import type { LatLng, RouteStep, SampledRoutePoint } from './types';

const EARTH_RADIUS_M = 6371008.8;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeBearing(a: LatLng, b: LatLng): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Signed shortest angle from a to b in [-180, 180] */
export function angleDiff(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

export function absAngleDiff(a: number, b: number): number {
  return Math.abs(angleDiff(a, b));
}

export function lerpAngle(a: number, b: number, t: number): number {
  return (a + angleDiff(a, b) * t + 360) % 360;
}

export function interpolateLatLng(a: LatLng, b: LatLng, t: number): LatLng {
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
}

/**
 * Resample raw OSRM route coordinates [lng, lat][] into evenly spaced points
 * with tighter spacing near turns and smooth look-ahead headings.
 */
export function resampleRoutePath(
  coordinates: [number, number][],
  steps: RouteStep[],
): SampledRoutePoint[] {
  if (coordinates.length < 2) {
    const only = coordinates[0] ?? [106.8456, -6.2088];
    return [
      {
        index: 0,
        lat: only[1],
        lng: only[0],
        distFromStart: 0,
        bearing: 0,
        lookAheadBearing: 0,
        stepIndex: 0,
        isNearTurn: true,
      },
    ];
  }

  // Compute cumulative distance along raw polyline
  const cumDist: number[] = [0];
  let totalDist = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const prev: LatLng = { lat: coordinates[i - 1][1], lng: coordinates[i - 1][0] };
    const curr: LatLng = { lat: coordinates[i][1], lng: coordinates[i][0] };
    totalDist += haversineMeters(prev, curr);
    cumDist.push(totalDist);
  }

  // Adaptive target spacing so short city trips are super dense (~18m)
  // and very long inter-city trips stay smooth & responsive (<= 550 frames)
  const baseSpacing =
    totalDist <= 6000
      ? 18
      : totalDist <= 15000
        ? 25
        : Math.min(80, Math.max(30, totalDist / 500));
  const turnSpacing = Math.min(14, baseSpacing);

  // Collect distances of major turns for denser sampling & key-turn mode
  const majorTurnDists = steps
    .filter((s) => s.isMajorTurn)
    .map((s) => s.startDistMeters);

  const isCloseToMajorTurn = (dist: number, threshold: number): boolean => {
    for (const td of majorTurnDists) {
      if (Math.abs(dist - td) <= threshold) return true;
    }
    return false;
  };

  // Helper to get point at exact distance along polyline
  let segCursor = 0;
  const pointAtDistance = (targetDist: number): LatLng => {
    const clamped = Math.max(0, Math.min(totalDist, targetDist));
    while (segCursor < cumDist.length - 2 && cumDist[segCursor + 1] < clamped) {
      segCursor++;
    }
    while (segCursor > 0 && cumDist[segCursor] > clamped) {
      segCursor--;
    }
    const segStart = cumDist[segCursor];
    const segEnd = cumDist[segCursor + 1];
    const segLen = segEnd - segStart;
    const t = segLen > 0.001 ? (clamped - segStart) / segLen : 0;
    return interpolateLatLng(
      { lat: coordinates[segCursor][1], lng: coordinates[segCursor][0] },
      { lat: coordinates[segCursor + 1][1], lng: coordinates[segCursor + 1][0] },
      t,
    );
  };

  // Walk along route distance with adaptive step
  const rawSamples: { lat: number; lng: number; distFromStart: number; isNearTurn: boolean }[] = [];
  let d = 0;
  while (d < totalDist) {
    const nearTurn = isCloseToMajorTurn(d, 55);
    const pt = pointAtDistance(d);
    rawSamples.push({ ...pt, distFromStart: d, isNearTurn: nearTurn || d < 40 || totalDist - d < 40 });
    d += nearTurn ? turnSpacing : baseSpacing;
  }

  // Always include final destination point
  const endPt = pointAtDistance(totalDist);
  const last = rawSamples[rawSamples.length - 1];
  if (!last || haversineMeters(last, endPt) > 4) {
    rawSamples.push({ ...endPt, distFromStart: totalDist, isNearTurn: true });
  }

  // Map each point to its active step & compute immediate + look-ahead bearing
  const result: SampledRoutePoint[] = rawSamples.map((pt, idx) => {
    const nextPt = rawSamples[Math.min(rawSamples.length - 1, idx + 1)];
    const prevPt = rawSamples[Math.max(0, idx - 1)];
    const bearing =
      idx < rawSamples.length - 1
        ? computeBearing(pt, nextPt)
        : computeBearing(prevPt, pt);

    // Look ahead ~25-35m for natural corner anticipation
    const lookAheadIdx = Math.min(rawSamples.length - 1, idx + 2);
    const lookAheadTarget = rawSamples[lookAheadIdx];
    const rawLookAhead =
      lookAheadIdx > idx ? computeBearing(pt, lookAheadTarget) : bearing;
    const lookAheadBearing = lerpAngle(bearing, rawLookAhead, 0.55);

    // Find current active route step based on distance
    let stepIndex = 0;
    for (let s = 0; s < steps.length; s++) {
      if (steps[s].startDistMeters <= pt.distFromStart + 3) {
        stepIndex = s;
      } else {
        break;
      }
    }

    return {
      index: idx,
      lat: pt.lat,
      lng: pt.lng,
      distFromStart: pt.distFromStart,
      bearing,
      lookAheadBearing,
      stepIndex,
      isNearTurn: pt.isNearTurn,
    };
  });

  // One light circular smoothing pass on lookAheadBearing to eliminate jitter
  for (let i = 1; i < result.length - 1; i++) {
    const prevB = result[i - 1].lookAheadBearing;
    const currB = result[i].lookAheadBearing;
    const nextB = result[i + 1].lookAheadBearing;
    const avgNeighbors = lerpAngle(prevB, nextB, 0.5);
    result[i].lookAheadBearing = lerpAngle(currB, avgNeighbors, 0.25);
  }

  return result;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 mnt';
  const totalMin = Math.max(1, Math.round(seconds / 60));
  if (totalMin < 60) return `${totalMin} mnt`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs} jam ${mins} mnt` : `${hrs} jam`;
}

export function formatShotDate(raw: string): string {
  if (!raw) return '';
  const clean = raw.split(' ')[0];
  const date = new Date(clean);
  if (Number.isNaN(date.getTime())) return clean;
  return date.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
}
