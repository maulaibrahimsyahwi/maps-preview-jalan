import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Maximize2, Minimize2 } from 'lucide-react';
import { haversineMeters } from '../engine/geometry';
import { ensureMapLibreWorker } from '../engine/maplibreSetup';
import type { ComputedRoute, PlaybackFrame } from '../engine/types';
import { OPENFREEMAP_LIBERTY_STYLE } from './MapStage';

ensureMapLibreWorker();

interface SyncedMinimapProps {
  route: ComputedRoute;
  frames: PlaybackFrame[];
  currentFrameIndex: number;
  onSeekFrame: (index: number) => void;
}

/**
 * Interactive bottom-right MapLibre minimap synced in real time to the active playback frame.
 * Clicking anywhere on the minimap snaps smoothly to the nearest frame on the route!
 */
export function SyncedMinimap({
  route,
  frames,
  currentFrameIndex,
  onSeekFrame,
}: SyncedMinimapProps) {
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const framesRef = useRef(frames);
  const seekRef = useRef(onSeekFrame);
  framesRef.current = frames;
  seekRef.current = onSeekFrame;

  // Mount minimap
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const first = route.coordinates[0] ?? [106.8456, -6.185];
    const map = new maplibregl.Map({
      container: el,
      style: OPENFREEMAP_LIBERTY_STYLE,
      center: first,
      zoom: 14.2,
      pitch: 0,
      attributionControl: false,
      dragRotate: false,
    });

    map.on('load', () => {
      readyRef.current = true;
      map.addSource('mini-route-base', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: route.coordinates },
        },
      });
      map.addSource('mini-route-covered', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'mini-route-base-line',
        type: 'line',
        source: 'mini-route-base',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 4,
          'line-opacity': 0.85,
        },
      });

      map.addLayer({
        id: 'mini-route-cov-line',
        type: 'line',
        source: 'mini-route-covered',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#10b981',
          'line-width': 4.5,
          'line-opacity': 0.98,
        },
      });

      const bounds = new maplibregl.LngLatBounds();
      for (const c of route.coordinates) bounds.extend(c);
      map.fitBounds(bounds, { padding: 26, maxZoom: 15, duration: 0 });
    });

    // Click anywhere on minimap -> jump video straight to closest frame on route
    map.on('click', (e: maplibregl.MapMouseEvent) => {
      const list = framesRef.current;
      if (list.length === 0) return;
      const clicked = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < list.length; i++) {
        const d = haversineMeters(clicked, list[i].routePoint);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }
      seekRef.current(nearestIdx);
    });

    mapRef.current = map;
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, [route.id]);

  // Resize minimap when expanded/collapsed
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.resize();
    }, 230);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  // Update green covered segments
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource('mini-route-covered') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const features: Array<{
      type: 'Feature';
      properties: Record<string, never>;
      geometry: { type: 'LineString'; coordinates: [number, number][] };
    }> = [];
    let seg: [number, number][] = [];
    for (const f of frames) {
      if (f.photo || f.googlePano) {
        seg.push([f.routePoint.lng, f.routePoint.lat]);
      } else {
        if (seg.length >= 2) {
          features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
        seg = [];
      }
    }
    if (seg.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: seg },
      });
    }
    src.setData({ type: 'FeatureCollection', features });
  }, [frames]);

  // Move marker & pan minimap smoothly with active frame
  useEffect(() => {
    const map = mapRef.current;
    const frame = frames[currentFrameIndex];
    if (!map || !frame) return;

    const { lat, lng, lookAheadBearing } = frame.routePoint;
    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'mini-vehicle';
      el.innerHTML = `<div class="mini-vehicle__cone"></div><div class="mini-vehicle__dot"></div>`;
      markerRef.current = new maplibregl.Marker({
        element: el,
        rotationAlignment: 'map',
      })
        .setLngLat([lng, lat])
        .setRotation(lookAheadBearing)
        .addTo(map);
    } else {
      markerRef.current.setLngLat([lng, lat]).setRotation(lookAheadBearing);
    }

    map.easeTo({
      center: [lng, lat],
      duration: 280,
    });
  }, [frames, currentFrameIndex]);

  return (
    <div className={`minimap-card ${expanded ? 'is-expanded' : ''}`}>
      <div ref={containerRef} className="minimap-canvas" />
      <div className="minimap-header">
        <span className="minimap-hint">Klik rute untuk loncat</span>
        <button
          type="button"
          id="btn-toggle-minimap-size"
          className="minimap-resize-btn"
          title={expanded ? 'Kecilkan Peta' : 'Perbesar Peta'}
          aria-label={expanded ? 'Kecilkan minimap' : 'Perbesar minimap'}
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      </div>
      <div className="minimap-legend">
        <span className="legend-dot legend-dot--photo" /> Foto Jalan
        <span className="legend-dot legend-dot--3d" /> 3D
      </div>
    </div>
  );
}
