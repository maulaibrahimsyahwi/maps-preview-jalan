import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

let workerConfigured = false;

/**
 * MapLibre GL v6 resolves its worker relative to `import.meta.url`, which breaks
 * when Vite pre-bundles dependencies or serves from a subpath (like GitHub Pages).
 * Resolving `?url` against `window.location.href` guarantees an absolute worker URL
 * in local dev, production root, and subpath deployments across all browsers.
 */
export function ensureMapLibreWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  const absoluteUrl = new URL(maplibreWorkerUrl, window.location.href).href;
  maplibregl.setWorkerUrl(absoluteUrl);
}
