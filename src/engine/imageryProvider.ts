import { absAngleDiff, computeBearing, haversineMeters } from './geometry';
import type {
  ImageryResolutionStats,
  PlaybackFrame,
  SampledRoutePoint,
  StreetPhoto,
} from './types';

const KARTAVIEW_API = 'https://api.kartaview.org/2.0';

interface KvRawPhoto {
  id: string | number;
  lat: string | number;
  lng: string | number;
  matchLat?: string | number;
  matchLng?: string | number;
  heading?: string | number;
  headers?: string | number;
  projection?: string;
  fieldOfView?: string | number;
  imageProcUrl?: string;
  imageThUrl?: string;
  fileurlProc?: string;
  fileurlTh?: string;
  shotDate?: string;
  dateAdded?: string;
  sequenceId?: string | number;
  sequenceIndex?: string | number;
  status?: string;
}

interface KvResponse {
  status?: { apiCode?: number; httpCode?: number };
  result?: {
    data?: KvRawPhoto[];
    hasMoreData?: boolean;
  };
}

function parseRawKvPhoto(raw: KvRawPhoto): StreetPhoto | null {
  const lat = Number(raw.matchLat || raw.lat);
  const lng = Number(raw.matchLng || raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return null;
  }

  const imageUrl = raw.imageProcUrl || raw.fileurlProc || raw.imageThUrl || raw.fileurlTh;
  if (!imageUrl) return null;

  const headingNum = Number(raw.heading);
  const headersNum = Number(raw.headers);
  let heading: number | null = null;
  if (Number.isFinite(headingNum) && headingNum > 0) {
    heading = ((headingNum % 360) + 360) % 360;
  } else if (Number.isFinite(headersNum) && headersNum > 0) {
    heading = ((headersNum % 360) + 360) % 360;
  }

  const fov = Number(raw.fieldOfView) || 0;
  const isSphere = raw.projection?.toUpperCase() === 'SPHERE' || fov >= 300;

  return {
    id: `kv-${raw.id}`,
    lat,
    lng,
    heading,
    projection: isSphere ? 'SPHERE' : 'PLANE',
    fieldOfView: isSphere ? 360 : fov || 90,
    imageUrl,
    thumbUrl: raw.imageThUrl || raw.fileurlTh || imageUrl,
    shotDate: raw.shotDate || raw.dateAdded || '',
    sequenceId: String(raw.sequenceId ?? ''),
    sequenceIndex: Number(raw.sequenceIndex ?? 0),
    provider: 'kartaview',
  };
}

/**
 * Infer missing headings from consecutive frames in the same KartaView sequence.
 */
function enrichSequenceHeadings(photos: StreetPhoto[]): void {
  const bySeq = new Map<string, StreetPhoto[]>();
  for (const p of photos) {
    if (!p.sequenceId) continue;
    const arr = bySeq.get(p.sequenceId) ?? [];
    arr.push(p);
    bySeq.set(p.sequenceId, arr);
  }

  for (const seqPhotos of bySeq.values()) {
    if (seqPhotos.length < 2) continue;
    seqPhotos.sort((a, b) => a.sequenceIndex - b.sequenceIndex);
    for (let i = 0; i < seqPhotos.length; i++) {
      if (seqPhotos[i].heading !== null) continue;
      const next = seqPhotos[Math.min(seqPhotos.length - 1, i + 1)];
      const prev = seqPhotos[Math.max(0, i - 1)];
      const dist = haversineMeters(prev, next);
      if (dist > 1.5) {
        seqPhotos[i].heading = computeBearing(prev, next);
      }
    }
  }
}

/**
 * Spatial grid hash for fast O(1) nearest photo lookups along routes of any length.
 */
class PhotoSpatialIndex {
  private cells = new Map<string, StreetPhoto[]>();
  private seen = new Set<string>();
  // ~110m per grid cell
  private cellSize = 0.001;

  private keyFor(lat: number, lng: number): string {
    return `${Math.floor(lat / this.cellSize)}:${Math.floor(lng / this.cellSize)}`;
  }

  addMany(photos: StreetPhoto[]): number {
    let added = 0;
    for (const p of photos) {
      if (this.seen.has(p.id)) continue;
      this.seen.add(p.id);
      const k = this.keyFor(p.lat, p.lng);
      const arr = this.cells.get(k);
      if (arr) arr.push(p);
      else this.cells.set(k, [p]);
      added++;
    }
    return added;
  }

  getAll(): StreetPhoto[] {
    const out: StreetPhoto[] = [];
    for (const arr of this.cells.values()) out.push(...arr);
    return out;
  }

  queryNear(lat: number, lng: number): StreetPhoto[] {
    const cx = Math.floor(lat / this.cellSize);
    const cy = Math.floor(lng / this.cellSize);
    const results: StreetPhoto[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.cells.get(`${cx + dx}:${cy + dy}`);
        if (bucket) results.push(...bucket);
      }
    }
    return results;
  }

  get size(): number {
    return this.seen.size;
  }
}

function scoreCandidate(
  photo: StreetPhoto,
  point: SampledRoutePoint,
  prevSequenceId: string | null,
  prefer360: boolean,
): number | null {
  const dist = haversineMeters(point, photo);
  const maxDist = photo.projection === 'SPHERE' ? 42 : 34;
  if (dist > maxDist) return null;

  // For flat dashcam photos, reject opposite-direction captures so user never rides backwards
  let directionBonus = 0;
  if (photo.projection === 'PLANE') {
    if (photo.heading !== null) {
      const diff = absAngleDiff(photo.heading, point.bearing);
      if (diff > 68) return null;
      directionBonus = (68 - diff) * 0.45;
    }
  } else {
    // 360° sphere can look in ANY road direction cleanly
    directionBonus = prefer360 ? 38 : 18;
    if (photo.heading !== null) {
      const diff = absAngleDiff(photo.heading, point.bearing);
      // Slight preference for same-lane direction on divided highways
      directionBonus += diff < 60 ? 10 : 0;
    }
  }

  const distScore = (maxDist - dist) * 1.4;
  const continuityBonus = prevSequenceId && photo.sequenceId === prevSequenceId ? 16 : 0;

  let recencyBonus = 0;
  if (photo.shotDate) {
    const year = Number(photo.shotDate.slice(0, 4));
    if (year >= 2021) recencyBonus = Math.min(34, (year - 2020) * 10);
    else if (year === 2020) recencyBonus = 2;
  }

  return distScore + directionBonus + continuityBonus + recencyBonus;
}

export function matchPhotosToRoute(
  sampledPoints: SampledRoutePoint[],
  index: PhotoSpatialIndex,
  resolvedUpToIndex: number,
  prefer360: boolean,
): { frames: PlaybackFrame[]; matchedCount: number; sphereCount: number; dashcamCount: number } {
  let prevSeqId: string | null = null;
  let lastPhotoId: string | null = null;
  let matchedCount = 0;
  let sphereCount = 0;
  let dashcamCount = 0;

  const frames: PlaybackFrame[] = sampledPoints.map((pt, idx) => {
    const candidates = index.queryNear(pt.lat, pt.lng);
    let bestPhoto: StreetPhoto | null = null;
    let bestScore = -Infinity;

    for (const c of candidates) {
      // Avoid repeating exact same photo on consecutive sampled points if a fresh neighbor exists
      const repeatPenalty = c.id === lastPhotoId ? -22 : 0;
      const score = scoreCandidate(c, pt, prevSeqId, prefer360);
      if (score !== null && score + repeatPenalty > bestScore) {
        bestScore = score + repeatPenalty;
        bestPhoto = c;
      }
    }

    if (bestPhoto) {
      prevSeqId = bestPhoto.sequenceId;
      lastPhotoId = bestPhoto.id;
      matchedCount++;
      if (bestPhoto.projection === 'SPHERE') sphereCount++;
      else dashcamCount++;
    }

    const mode = bestPhoto
      ? bestPhoto.projection === 'SPHERE'
        ? 'sphere360'
        : 'dashcam'
      : 'map3d';

    return {
      index: idx,
      routePoint: pt,
      photo: bestPhoto,
      mode,
      resolved: idx <= resolvedUpToIndex || bestPhoto !== null,
    };
  });

  return { frames, matchedCount, sphereCount, dashcamCount };
}

async function fetchKvNearby(
  lat: number,
  lng: number,
  radius: number,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const url = `${KARTAVIEW_API}/photo/?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}&radius=${radius}&orderBy=id&orderDirection=desc&itemsPerPage=24`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as KvResponse;
  const rows = data.result?.data ?? [];
  const parsed: StreetPhoto[] = [];
  for (const r of rows) {
    const p = parseRawKvPhoto(r);
    if (p) parsed.push(p);
  }
  return parsed;
}

async function fetchKvSequencePage(
  sequenceId: string,
  page: number,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const url = `${KARTAVIEW_API}/photo/?sequenceId=${encodeURIComponent(sequenceId)}&page=${page}&itemsPerPage=150`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as KvResponse;
  const rows = data.result?.data ?? [];
  const parsed: StreetPhoto[] = [];
  for (const r of rows) {
    const p = parseRawKvPhoto(r);
    if (p) parsed.push(p);
  }
  return parsed;
}

interface MapillaryRawImage {
  id: string;
  compass_angle?: number;
  is_pano?: boolean;
  captured_at?: number;
  thumb_1024_url?: string;
  thumb_2048_url?: string;
  sequence?: string;
  computed_geometry?: { coordinates: [number, number] };
  geometry?: { coordinates: [number, number] };
}

async function fetchMapillaryGap(
  lat: number,
  lng: number,
  token: string,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const delta = 0.0028; // ~300m box
  const bbox = `${(lng - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
  const fields = 'id,geometry,computed_geometry,compass_angle,is_pano,thumb_1024_url,thumb_2048_url,captured_at,sequence';
  const url = `https://graph.mapillary.com/images?access_token=${encodeURIComponent(token)}&fields=${fields}&bbox=${bbox}&limit=120`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: MapillaryRawImage[] };
  const out: StreetPhoto[] = [];
  for (const img of json.data ?? []) {
    const coords = img.computed_geometry?.coordinates ?? img.geometry?.coordinates;
    const imageUrl = img.thumb_2048_url || img.thumb_1024_url;
    if (!coords || !imageUrl) continue;
    const shotDate = img.captured_at ? new Date(img.captured_at).toISOString().slice(0, 10) : '';
    out.push({
      id: `mly-${img.id}`,
      lat: coords[1],
      lng: coords[0],
      heading: typeof img.compass_angle === 'number' ? ((img.compass_angle % 360) + 360) % 360 : null,
      projection: img.is_pano ? 'SPHERE' : 'PLANE',
      fieldOfView: img.is_pano ? 360 : 90,
      imageUrl,
      thumbUrl: img.thumb_1024_url || imageUrl,
      shotDate,
      sequenceId: img.sequence || `mly-seq-${img.id}`,
      sequenceIndex: 0,
      provider: 'mapillary',
    });
  }
  return out;
}

export interface ResolveRouteImageryOptions {
  sampledPoints: SampledRoutePoint[];
  prefer360: boolean;
  mapillaryToken?: string;
  signal: AbortSignal;
  onUpdate: (frames: PlaybackFrame[], stats: ImageryResolutionStats) => void;
}

/**
 * Sequence-aware progressive resolver:
 * 1. Walks along route corridor, skipping points already covered by fetched sequences.
 * 2. When finding a photo at an uncovered segment, fetches its 150-photo sequence window in 1 call!
 * 3. Streams updates live so user can start watching immediately while background buffering completes.
 */
export async function resolveRouteImagery(options: ResolveRouteImageryOptions): Promise<void> {
  const { sampledPoints, prefer360, mapillaryToken, signal, onUpdate } = options;
  const totalPoints = sampledPoints.length;
  const spatialIndex = new PhotoSpatialIndex();
  const fetchedSeqPages = new Set<string>();
  let apiCallsUsed = 0;

  const emitProgress = (resolvedUpTo: number, isResolving: boolean, statusMessage: string) => {
    const { frames, matchedCount, sphereCount, dashcamCount } = matchPhotosToRoute(
      sampledPoints,
      spatialIndex,
      resolvedUpTo,
      prefer360,
    );
    const coveragePercent = totalPoints > 0 ? Math.round((matchedCount / totalPoints) * 100) : 0;
    const progressPercent = isResolving
      ? Math.min(98, Math.round(((resolvedUpTo + 1) / Math.max(1, totalPoints)) * 100))
      : 100;

    onUpdate(frames, {
      totalPoints,
      resolvedPoints: isResolving ? Math.min(totalPoints, resolvedUpTo + 1) : totalPoints,
      photoMatchedPoints: matchedCount,
      sphereCount,
      dashcamCount,
      coveragePercent,
      isResolving,
      progressPercent,
      statusMessage,
      apiCallsUsed,
    });
  };

  // Emit initial immediate skeleton (allows instant 3D view while first photos arrive)
  emitProgress(0, true, 'Mencari foto jalan KartaView di titik awal...');

  // Budget cap to stay safely inside KartaView's generous free public rate limit
  const MAX_API_CALLS = 24;
  const PROBE_STEP_METERS = Math.max(180, (sampledPoints[totalPoints - 1]?.distFromStart ?? 1000) / 16);
  let lastProbedDist = -9999;

  for (let i = 0; i < totalPoints; i++) {
    if (signal.aborted) return;

    const pt = sampledPoints[i];

    // Check if this point is ALREADY covered by our pooled sequences!
    const existingCandidates = spatialIndex.queryNear(pt.lat, pt.lng);
    const alreadyCovered = existingCandidates.some(
      (c) => scoreCandidate(c, pt, null, prefer360) !== null,
    );

    if (alreadyCovered) {
      if (i % 12 === 0) {
        emitProgress(i, true, `Memuat foto jalan sepanjang rute (${spatialIndex.size} frame ditemukan)...`);
      }
      continue;
    }

    // Avoid over-probing consecutive dead zones (e.g. closed alleys)
    if (pt.distFromStart - lastProbedDist < PROBE_STEP_METERS && i !== 0 && i !== totalPoints - 1) {
      continue;
    }

    if (apiCallsUsed >= MAX_API_CALLS) {
      break;
    }

    lastProbedDist = pt.distFromStart;

    try {
      apiCallsUsed++;
      const nearby = await fetchKvNearby(pt.lat, pt.lng, 120, signal);
      if (signal.aborted) return;

      if (nearby.length > 0) {
        spatialIndex.addMany(nearby);

        // Pick top sequence(s) matching this route point to expand in 1 batch call (150 frames!)
        const rankedSeqs = nearby
          .filter((p) => p.sequenceId)
          .map((p) => ({
            photo: p,
            score: scoreCandidate(p, pt, null, prefer360) ?? -100,
          }))
          .sort((a, b) => b.score - a.score);

        const bestSeq = rankedSeqs[0]?.photo;
        if (bestSeq && apiCallsUsed < MAX_API_CALLS) {
          const basePage = Math.max(1, Math.floor(bestSeq.sequenceIndex / 150) + 1);
          const pageKey = `${bestSeq.sequenceId}:${basePage}`;
          if (!fetchedSeqPages.has(pageKey)) {
            fetchedSeqPages.add(pageKey);
            apiCallsUsed++;
            const seqBatch = await fetchKvSequencePage(bestSeq.sequenceId, basePage, signal);
            if (signal.aborted) return;
            if (seqBatch.length > 0) {
              enrichSequenceHeadings(seqBatch);
              spatialIndex.addMany(seqBatch);

              // Check if sequence continues forward along route into an adjacent page
              const tailPt = sampledPoints[Math.min(totalPoints - 1, i + 10)];
              const firstInBatch = seqBatch[0];
              const lastInBatch = seqBatch[seqBatch.length - 1];
              if (tailPt && firstInBatch && lastInBatch && apiCallsUsed < MAX_API_CALLS) {
                const distToEnd = haversineMeters(tailPt, lastInBatch);
                const distToStart = haversineMeters(tailPt, firstInBatch);
                const nextPage = distToEnd < distToStart ? basePage + 1 : basePage - 1;
                const nextKey = `${bestSeq.sequenceId}:${nextPage}`;
                if (nextPage >= 1 && !fetchedSeqPages.has(nextKey) && Math.min(distToEnd, distToStart) < 350) {
                  fetchedSeqPages.add(nextKey);
                  apiCallsUsed++;
                  const nextBatch = await fetchKvSequencePage(bestSeq.sequenceId, nextPage, signal);
                  if (signal.aborted) return;
                  enrichSequenceHeadings(nextBatch);
                  spatialIndex.addMany(nextBatch);
                }
              }
            }
          }
        }
      } else if (mapillaryToken && mapillaryToken.trim().length > 10 && apiCallsUsed < MAX_API_CALLS) {
        // Optional Mapillary free-token fallback for uncovered road segments
        apiCallsUsed++;
        const mlyPhotos = await fetchMapillaryGap(pt.lat, pt.lng, mapillaryToken.trim(), signal);
        if (signal.aborted) return;
        spatialIndex.addMany(mlyPhotos);
      }

      emitProgress(
        i,
        true,
        spatialIndex.size > 0
          ? `Memindai rute · ${spatialIndex.size} foto siap diputar`
          : 'Memindai foto jalan sepanjang rute...',
      );
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      // Gracefully continue so partial failures never stop playback
    }
  }

  // Final enrichment across all collected sequence frames
  enrichSequenceHeadings(spatialIndex.getAll());
  if (!signal.aborted) {
    emitProgress(totalPoints - 1, false, 'Rute siap diputar');
  }
}

/**
 * Sliding-window image preloader so consecutive frames switch smoothly without flicker.
 */
export class FramePreloader {
  private cache = new Map<string, HTMLImageElement>();
  private inFlight = new Set<string>();
  private maxEntries = 64;

  preloadUrls(urls: string[]): void {
    for (const url of urls) {
      if (!url || this.cache.has(url) || this.inFlight.has(url)) continue;
      this.inFlight.add(url);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        this.inFlight.delete(url);
        this.cache.set(url, img);
        this.evictIfNeeded();
      };
      img.onerror = () => {
        this.inFlight.delete(url);
      };
      img.src = url;
    }
  }

  getLoaded(url: string): HTMLImageElement | undefined {
    return this.cache.get(url);
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
      else break;
    }
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }
}
