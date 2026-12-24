import { absAngleDiff, computeBearing, haversineMeters } from './geometry';
import type {
  ImageQuality,
  ImageryResolutionStats,
  PlaybackFrame,
  SampledRoutePoint,
  StreetPhoto,
} from './types';

const KARTAVIEW_API = 'https://api.kartaview.org/2.0';
const KV_CDN_PREFIX = 'https://cdn.kartaview.org/pr:sharp/';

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
  imageLthUrl?: string;
  imageThUrl?: string;
  fileurlProc?: string;
  fileurlLTh?: string;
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

/**
 * Rewrites KartaView CDN imgproxy URLs to fast, bandwidth-friendly WebP sizes:
 * - SPHERE 360°: raw is ~4.3 MB (13000×6500) -> resized WebP is ~60 KB (1440×720) — 70x smaller!
 * - PLANE Dashcam: raw is ~1.0 MB (2592×1944) -> resized WebP is ~70 KB (854×540) — 14x smaller!
 */
export function optimizeKvImageUrl(
  rawUrl: string,
  projection: 'SPHERE' | 'PLANE',
  quality: ImageQuality,
): string {
  if (!rawUrl || !rawUrl.startsWith(KV_CDN_PREFIX)) return rawUrl;
  const payload = rawUrl.slice(KV_CDN_PREFIX.length);
  if (!payload) return rawUrl;

  if (projection === 'SPHERE') {
    const spec =
      quality === 'hd' ? 'rs:fit:2048:1024/q:82/f:webp' : 'rs:fit:1440:720/q:75/f:webp';
    return `${KV_CDN_PREFIX}${spec}/${payload}`;
  }

  const spec =
    quality === 'hd' ? 'rs:fit:1280:960/q:82/f:webp' : 'rs:fit:854:540/q:75/f:webp';
  return `${KV_CDN_PREFIX}${spec}/${payload}`;
}

function parseRawKvPhoto(raw: KvRawPhoto, quality: ImageQuality): StreetPhoto | null {
  const lat = Number(raw.matchLat || raw.lat);
  const lng = Number(raw.matchLng || raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return null;
  }

  const fov = Number(raw.fieldOfView) || 0;
  const isSphere = raw.projection?.toUpperCase() === 'SPHERE' || fov >= 300;
  const projection: 'SPHERE' | 'PLANE' = isSphere ? 'SPHERE' : 'PLANE';

  // For SPHERE we must transform imageProcUrl (equirectangular 2:1);
  // for PLANE dashcam, imageLthUrl (1280x960) is already lighter and faster to resize on CDN!
  const baseUrl = isSphere
    ? raw.imageProcUrl || raw.imageLthUrl || raw.imageThUrl
    : raw.imageLthUrl || raw.imageProcUrl || raw.imageThUrl;

  if (!baseUrl) return null;

  const imageUrl = optimizeKvImageUrl(baseUrl, projection, quality);
  // Lightweight JPEG fallback if WebP transform returns an error
  const fallbackBase = isSphere
    ? raw.imageProcUrl
      ? optimizeKvImageUrl(raw.imageProcUrl, 'SPHERE', 'fast').replace('/f:webp', '')
      : raw.imageLthUrl || raw.imageThUrl || imageUrl
    : raw.imageLthUrl || raw.imageThUrl || imageUrl;

  const headingNum = Number(raw.heading);
  const headersNum = Number(raw.headers);
  let heading: number | null = null;
  if (Number.isFinite(headingNum) && headingNum > 0) {
    heading = ((headingNum % 360) + 360) % 360;
  } else if (Number.isFinite(headersNum) && headersNum > 0) {
    heading = ((headersNum % 360) + 360) % 360;
  }

  return {
    id: `kv-${raw.id}`,
    lat,
    lng,
    heading,
    projection,
    fieldOfView: isSphere ? 360 : fov || 90,
    imageUrl,
    thumbUrl: fallbackBase,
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

  let directionBonus = 0;
  if (photo.projection === 'PLANE') {
    if (photo.heading !== null) {
      const diff = absAngleDiff(photo.heading, point.bearing);
      if (diff > 68) return null;
      directionBonus = (68 - diff) * 0.45;
    }
  } else {
    directionBonus = prefer360 ? 38 : 18;
    if (photo.heading !== null) {
      const diff = absAngleDiff(photo.heading, point.bearing);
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
  quality: ImageQuality,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const url = `${KARTAVIEW_API}/photo/?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}&radius=${radius}&orderBy=id&orderDirection=desc&itemsPerPage=24`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as KvResponse;
  const rows = data.result?.data ?? [];
  const parsed: StreetPhoto[] = [];
  for (const r of rows) {
    const p = parseRawKvPhoto(r, quality);
    if (p) parsed.push(p);
  }
  return parsed;
}

async function fetchKvSequencePage(
  sequenceId: string,
  page: number,
  quality: ImageQuality,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const url = `${KARTAVIEW_API}/photo/?sequenceId=${encodeURIComponent(sequenceId)}&page=${page}&itemsPerPage=150`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as KvResponse;
  const rows = data.result?.data ?? [];
  const parsed: StreetPhoto[] = [];
  for (const r of rows) {
    const p = parseRawKvPhoto(r, quality);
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
  quality: ImageQuality,
  signal: AbortSignal,
): Promise<StreetPhoto[]> {
  const delta = 0.0028;
  const bbox = `${(lng - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
  const fields =
    'id,geometry,computed_geometry,compass_angle,is_pano,thumb_1024_url,thumb_2048_url,captured_at,sequence';
  const url = `https://graph.mapillary.com/images?access_token=${encodeURIComponent(token)}&fields=${fields}&bbox=${bbox}&limit=120`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: MapillaryRawImage[] };
  const out: StreetPhoto[] = [];
  for (const img of json.data ?? []) {
    const coords = img.computed_geometry?.coordinates ?? img.geometry?.coordinates;
    // Prefer lighter thumb_1024_url in fast video mode
    const imageUrl =
      quality === 'fast'
        ? img.thumb_1024_url || img.thumb_2048_url
        : img.thumb_2048_url || img.thumb_1024_url;
    if (!coords || !imageUrl) continue;
    const shotDate = img.captured_at ? new Date(img.captured_at).toISOString().slice(0, 10) : '';
    out.push({
      id: `mly-${img.id}`,
      lat: coords[1],
      lng: coords[0],
      heading:
        typeof img.compass_angle === 'number'
          ? ((img.compass_angle % 360) + 360) % 360
          : null,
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
  imageQuality: ImageQuality;
  mapillaryToken?: string;
  signal: AbortSignal;
  onUpdate: (frames: PlaybackFrame[], stats: ImageryResolutionStats) => void;
}

export async function resolveRouteImagery(options: ResolveRouteImageryOptions): Promise<void> {
  const { sampledPoints, prefer360, imageQuality, mapillaryToken, signal, onUpdate } = options;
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

  emitProgress(0, true, 'Mencari foto jalan KartaView di titik awal...');

  const MAX_API_CALLS = 24;
  const PROBE_STEP_METERS = Math.max(
    180,
    (sampledPoints[totalPoints - 1]?.distFromStart ?? 1000) / 16,
  );
  let lastProbedDist = -9999;

  for (let i = 0; i < totalPoints; i++) {
    if (signal.aborted) return;

    const pt = sampledPoints[i];
    const existingCandidates = spatialIndex.queryNear(pt.lat, pt.lng);
    const alreadyCovered = existingCandidates.some(
      (c) => scoreCandidate(c, pt, null, prefer360) !== null,
    );

    if (alreadyCovered) {
      if (i % 12 === 0) {
        emitProgress(
          i,
          true,
          `Memuat foto jalan sepanjang rute (${spatialIndex.size} frame ditemukan)...`,
        );
      }
      continue;
    }

    if (
      pt.distFromStart - lastProbedDist < PROBE_STEP_METERS &&
      i !== 0 &&
      i !== totalPoints - 1
    ) {
      continue;
    }

    if (apiCallsUsed >= MAX_API_CALLS) break;
    lastProbedDist = pt.distFromStart;

    try {
      apiCallsUsed++;
      const nearby = await fetchKvNearby(pt.lat, pt.lng, 120, imageQuality, signal);
      if (signal.aborted) return;

      if (nearby.length > 0) {
        spatialIndex.addMany(nearby);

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
            const seqBatch = await fetchKvSequencePage(
              bestSeq.sequenceId,
              basePage,
              imageQuality,
              signal,
            );
            if (signal.aborted) return;
            if (seqBatch.length > 0) {
              enrichSequenceHeadings(seqBatch);
              spatialIndex.addMany(seqBatch);

              const tailPt = sampledPoints[Math.min(totalPoints - 1, i + 10)];
              const firstInBatch = seqBatch[0];
              const lastInBatch = seqBatch[seqBatch.length - 1];
              if (tailPt && firstInBatch && lastInBatch && apiCallsUsed < MAX_API_CALLS) {
                const distToEnd = haversineMeters(tailPt, lastInBatch);
                const distToStart = haversineMeters(tailPt, firstInBatch);
                const nextPage = distToEnd < distToStart ? basePage + 1 : basePage - 1;
                const nextKey = `${bestSeq.sequenceId}:${nextPage}`;
                if (
                  nextPage >= 1 &&
                  !fetchedSeqPages.has(nextKey) &&
                  Math.min(distToEnd, distToStart) < 350
                ) {
                  fetchedSeqPages.add(nextKey);
                  apiCallsUsed++;
                  const nextBatch = await fetchKvSequencePage(
                    bestSeq.sequenceId,
                    nextPage,
                    imageQuality,
                    signal,
                  );
                  if (signal.aborted) return;
                  enrichSequenceHeadings(nextBatch);
                  spatialIndex.addMany(nextBatch);
                }
              }
            }
          }
        }
      } else if (
        mapillaryToken &&
        mapillaryToken.trim().length > 10 &&
        apiCallsUsed < MAX_API_CALLS
      ) {
        apiCallsUsed++;
        const mlyPhotos = await fetchMapillaryGap(
          pt.lat,
          pt.lng,
          mapillaryToken.trim(),
          imageQuality,
          signal,
        );
        if (signal.aborted) return;
        spatialIndex.addMany(mlyPhotos);
      }

      emitProgress(
        i,
        true,
        spatialIndex.size > 0
          ? `Memindai rute · ${spatialIndex.size} foto ringan siap diputar`
          : 'Memindai foto jalan sepanjang rute...',
      );
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }

  // Second pass: if user supplied a free Mapillary token, fill any remaining unmatched gaps!
  if (!signal.aborted && mapillaryToken && mapillaryToken.trim().length > 10) {
    const preCheck = matchPhotosToRoute(sampledPoints, spatialIndex, totalPoints - 1, prefer360);
    let lastMlyDist = -9999;
    let mlyCalls = 0;
    const MAX_MLY_CALLS = 10;

    for (const f of preCheck.frames) {
      if (signal.aborted || mlyCalls >= MAX_MLY_CALLS) break;
      if (f.photo) continue;
      if (f.routePoint.distFromStart - lastMlyDist < 260) continue;

      lastMlyDist = f.routePoint.distFromStart;
      mlyCalls++;
      apiCallsUsed++;
      try {
        const mlyPhotos = await fetchMapillaryGap(
          f.routePoint.lat,
          f.routePoint.lng,
          mapillaryToken.trim(),
          imageQuality,
          signal,
        );
        if (signal.aborted) return;
        if (mlyPhotos.length > 0) {
          spatialIndex.addMany(mlyPhotos);
          emitProgress(
            totalPoints - 1,
            true,
            `Menambal celah dengan Mapillary · ${spatialIndex.size} foto tersedia`,
          );
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
  }

  enrichSequenceHeadings(spatialIndex.getAll());
  if (!signal.aborted) {
    emitProgress(totalPoints - 1, false, 'Rute siap diputar');
  }
}

/**
 * Prioritized, concurrency-limited video frame preloader:
 * - Downloads frames in STRICT playback order (current+1, current+2, ...) with max 6 parallel connections
 *   so immediate next frames never starve behind distant frames.
 * - Pre-decodes bitmaps (`img.decode()`) before marking ready, eliminating UI hitching.
 * - Supports `waitForReady(url, timeoutMs)` so playback waits smoothly instead of skipping unloaded frames!
 */
export class FramePreloader {
  private cache = new Map<string, HTMLImageElement>();
  private failed = new Set<string>();
  private inFlight = new Map<string, Promise<HTMLImageElement | null>>();
  private queue: Array<{ url: string; fallbackUrl?: string }> = [];
  private activeCount = 0;
  private maxConcurrent = 6;
  private maxEntries = 90;
  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  /**
   * Replace pending queue with prioritized upcoming frames so seeking or advancing
   * always downloads the immediately needed frames first.
   */
  preloadOrdered(items: Array<{ url: string; fallbackUrl?: string }>): void {
    const nextQueue: Array<{ url: string; fallbackUrl?: string }> = [];
    const seen = new Set<string>();

    for (const item of items) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      if (this.cache.has(item.url) || this.failed.has(item.url) || this.inFlight.has(item.url)) {
        continue;
      }
      nextQueue.push(item);
    }

    this.queue = nextQueue;
    this.pump();
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (this.cache.has(next.url) || this.failed.has(next.url) || this.inFlight.has(next.url)) {
        continue;
      }
      this.startFetch(next.url, next.fallbackUrl);
    }
  }

  private startFetch(url: string, fallbackUrl?: string): Promise<HTMLImageElement | null> {
    const existing = this.inFlight.get(url);
    if (existing) return existing;

    this.activeCount++;
    const loadOne = (src: string): Promise<HTMLImageElement | null> =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
          if (typeof img.decode === 'function') {
            img
              .decode()
              .then(() => resolve(img))
              .catch(() => resolve(img));
          } else {
            resolve(img);
          }
        };
        img.onerror = () => resolve(null);
        img.src = src;
      });

    const promise = (async () => {
      let img = await loadOne(url);
      if (!img && fallbackUrl && fallbackUrl !== url) {
        img = await loadOne(fallbackUrl);
      }

      this.inFlight.delete(url);
      this.activeCount = Math.max(0, this.activeCount - 1);

      if (img && img.naturalWidth > 0) {
        this.cache.set(url, img);
        this.evictIfNeeded();
      } else {
        this.failed.add(url);
      }

      this.notify();
      this.pump();
      return img;
    })();

    this.inFlight.set(url, promise);
    return promise;
  }

  isReady(url: string): boolean {
    const img = this.cache.get(url);
    return Boolean(img && img.complete && img.naturalWidth > 0);
  }

  isFailed(url: string): boolean {
    return this.failed.has(url);
  }

  getLoaded(url: string): HTMLImageElement | undefined {
    return this.cache.get(url);
  }

  /**
   * Ensures a specific frame URL is downloaded & decoded before advancing playback.
   * Resolves to the loaded image (or null on failure/timeout).
   */
  async waitForReady(
    url: string,
    fallbackUrl?: string,
    timeoutMs = 3200,
  ): Promise<HTMLImageElement | null> {
    if (this.isReady(url)) return this.cache.get(url)!;
    if (this.failed.has(url)) return null;

    // Immediately kick off download ahead of queue
    const fetchPromise = this.inFlight.get(url) ?? this.startFetch(url, fallbackUrl);
    const timeoutPromise = new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), timeoutMs),
    );
    return Promise.race([fetchPromise, timeoutPromise]);
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
      else break;
    }
  }

  clear(): void {
    this.queue = [];
    this.cache.clear();
    this.failed.clear();
    this.inFlight.clear();
    this.activeCount = 0;
  }
}
