import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ensureMapLibreWorker } from '../engine/maplibreSetup';
import type { ComputedRoute, LatLng, PlaceResult, PlaybackFrame } from '../engine/types';

ensureMapLibreWorker();

export const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

interface MapStageProps {
  origin: PlaceResult | null;
  destination: PlaceResult | null;
  routes: ComputedRoute[];
  activeRouteIndex: number;
  frames: PlaybackFrame[];
  currentFrameIndex: number;
  isFollowCamActive: boolean;
  isPlaying: boolean;
  speed: number;
  pickMode: 'origin' | 'destination' | null;
  onMapPick: (pos: LatLng) => void;
  onSelectRoute: (index: number) => void;
  onCenterChange?: (center: LatLng) => void;
}

/**
 * Full-viewport MapLibre GL 3D map powered by OpenFreeMap (100% free, zero API keys).
 * Serves two seamless roles:
 * 1. Interactive exploration & click-to-pin origin/destination map before playback.
 * 2. Smooth 3D Follow-Cam (pitch 65°, 3D buildings) automatically revealed whenever
 *    a segment has no street-level photo or when the user chooses Full 3D mode.
 */
export function MapStage({
  origin,
  destination,
  routes,
  activeRouteIndex,
  frames,
  currentFrameIndex,
  isFollowCamActive,
  isPlaying,
  speed,
  pickMode,
  onMapPick,
  onSelectRoute,
  onCenterChange,
}: MapStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const originMarkerRef = useRef<maplibregl.Marker | null>(null);
  const destMarkerRef = useRef<maplibregl.Marker | null>(null);
  const vehicleMarkerRef = useRef<maplibregl.Marker | null>(null);
  const callbacksRef = useRef({ onMapPick, onSelectRoute, onCenterChange, pickMode });
  callbacksRef.current = { onMapPick, onSelectRoute, onCenterChange, pickMode };

  const activeRoute = routes[activeRouteIndex] ?? null;

  // Mount MapLibre map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new maplibregl.Map({
      container,
      style: OPENFREEMAP_LIBERTY_STYLE,
      center: [106.8456, -6.185], // Indonesia / Jakarta default, freely pannable worldwide
      zoom: 12.2,
      pitch: 32,
      bearing: 0,
      maxPitch: 75,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: 'KartaView (CC-BY-SA) · OSRM',
      }),
      'bottom-left',
    );

    map.on('load', () => {
      mapReadyRef.current = true;

      // Sources for alternative routes, active route (base + covered segments)
      map.addSource('alt-routes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addSource('active-route-base', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addSource('active-route-covered', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'alt-routes-line',
        type: 'line',
        source: 'alt-routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#64748b',
          'line-width': 5,
          'line-opacity': 0.55,
          'line-dasharray': [2, 1.5],
        },
      });

      map.addLayer({
        id: 'active-route-casing',
        type: 'line',
        source: 'active-route-base',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#0b1220',
          'line-width': 10,
          'line-opacity': 0.72,
        },
      });

      // Sky-blue base = 3D follow-cam segments
      map.addLayer({
        id: 'active-route-line',
        type: 'line',
        source: 'active-route-base',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 6,
          'line-opacity': 0.92,
        },
      });

      // Emerald overlay = segments with verified KartaView/Mapillary street photos
      map.addLayer({
        id: 'active-route-covered-line',
        type: 'line',
        source: 'active-route-covered',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#10b981',
          'line-width': 6.5,
          'line-opacity': 0.98,
        },
      });

      map.on('click', 'alt-routes-line', (e: maplibregl.MapLayerMouseEvent) => {
        if (callbacksRef.current.pickMode) return;
        const routeIdx = e.features?.[0]?.properties?.routeIndex;
        if (typeof routeIdx === 'number') {
          callbacksRef.current.onSelectRoute(routeIdx);
        }
      });

      map.on('mouseenter', 'alt-routes-line', () => {
        if (!callbacksRef.current.pickMode) {
          map.getCanvas().style.cursor = 'pointer';
        }
      });
      map.on('mouseleave', 'alt-routes-line', () => {
        map.getCanvas().style.cursor = callbacksRef.current.pickMode ? 'crosshair' : '';
      });
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (callbacksRef.current.pickMode) {
        callbacksRef.current.onMapPick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      }
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      callbacksRef.current.onCenterChange?.({ lat: c.lat, lng: c.lng });
    });

    mapRef.current = map;

    return () => {
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      vehicleMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  // Update cursor when pick-on-map mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode ? 'crosshair' : '';
  }, [pickMode]);

  // Update Origin & Destination pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (origin) {
      if (!originMarkerRef.current) {
        const el = document.createElement('div');
        el.className = 'map-pin map-pin--origin';
        el.innerHTML = '<span>A</span>';
        originMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([origin.lng, origin.lat])
          .addTo(map);
      } else {
        originMarkerRef.current.setLngLat([origin.lng, origin.lat]);
      }
    } else if (originMarkerRef.current) {
      originMarkerRef.current.remove();
      originMarkerRef.current = null;
    }

    if (destination) {
      if (!destMarkerRef.current) {
        const el = document.createElement('div');
        el.className = 'map-pin map-pin--dest';
        el.innerHTML = '<span>B</span>';
        destMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([destination.lng, destination.lat])
          .addTo(map);
      } else {
        destMarkerRef.current.setLngLat([destination.lng, destination.lat]);
      }
    } else if (destMarkerRef.current) {
      destMarkerRef.current.remove();
      destMarkerRef.current = null;
    }
  }, [origin, destination]);

  // Update route GeoJSON sources & fit camera when a new route is calculated
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applySources = () => {
      const altSrc = map.getSource('alt-routes') as maplibregl.GeoJSONSource | undefined;
      const baseSrc = map.getSource('active-route-base') as maplibregl.GeoJSONSource | undefined;
      if (!altSrc || !baseSrc) return;

      altSrc.setData({
        type: 'FeatureCollection',
        features: routes
          .filter((_, idx) => idx !== activeRouteIndex)
          .map((r) => ({
            type: 'Feature',
            properties: { routeIndex: r.index },
            geometry: { type: 'LineString', coordinates: r.coordinates },
          })),
      });

      baseSrc.setData({
        type: 'FeatureCollection',
        features: activeRoute
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: activeRoute.coordinates },
              },
            ]
          : [],
      });
    };

    if (mapReadyRef.current) {
      applySources();
    } else {
      map.once('load', applySources);
    }

    // Fit overview bounds when not in follow-cam mode
    if (activeRoute && activeRoute.coordinates.length >= 2 && !isFollowCamActive) {
      const bounds = new maplibregl.LngLatBounds();
      for (const coord of activeRoute.coordinates) {
        bounds.extend(coord);
      }
      map.fitBounds(bounds, {
        padding: { top: 110, right: 80, bottom: 130, left: 390 },
        maxZoom: 16,
        pitch: 36,
        duration: 850,
      });
    }
  }, [routes, activeRoute, activeRouteIndex, isFollowCamActive]);

  // Draw emerald overlay segments wherever real street photos exist
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    const covSrc = map.getSource('active-route-covered') as maplibregl.GeoJSONSource | undefined;
    if (!covSrc) return;

    const features: Array<{
      type: 'Feature';
      properties: Record<string, never>;
      geometry: { type: 'LineString'; coordinates: [number, number][] };
    }> = [];
    let currentLine: [number, number][] = [];

    for (const frame of frames) {
      if (frame.photo) {
        currentLine.push([frame.routePoint.lng, frame.routePoint.lat]);
      } else {
        if (currentLine.length >= 2) {
          features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: currentLine },
          });
        }
        currentLine = [];
      }
    }
    if (currentLine.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: currentLine },
      });
    }

    covSrc.setData({ type: 'FeatureCollection', features });
  }, [frames]);

  // Animate 3D Follow-Cam & live vehicle puck along current playback frame
  useEffect(() => {
    const map = mapRef.current;
    const frame = frames[currentFrameIndex];
    if (!map || !frame) {
      if (vehicleMarkerRef.current) {
        vehicleMarkerRef.current.remove();
        vehicleMarkerRef.current = null;
      }
      return;
    }

    const { lat, lng, lookAheadBearing } = frame.routePoint;

    if (!vehicleMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'vehicle-puck';
      el.innerHTML = `<div class="vehicle-puck__arrow"></div><div class="vehicle-puck__dot"></div>`;
      vehicleMarkerRef.current = new maplibregl.Marker({
        element: el,
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat([lng, lat])
        .setRotation(lookAheadBearing)
        .addTo(map);
    } else {
      vehicleMarkerRef.current.setLngLat([lng, lat]).setRotation(lookAheadBearing);
    }

    if (isFollowCamActive) {
      const duration = isPlaying ? Math.max(180, Math.round(920 / Math.max(0.5, speed))) : 420;
      map.easeTo({
        center: [lng, lat],
        bearing: lookAheadBearing,
        pitch: 66,
        zoom: 18.1,
        duration,
        easing: (t: number) => t, // Linear during continuous playback feels like gliding smoothly
      });
    }
  }, [frames, currentFrameIndex, isFollowCamActive, isPlaying, speed]);

  return (
    <div
      ref={containerRef}
      id="main-map-stage"
      className="map-stage"
      aria-label="Peta interaktif 3D"
    />
  );
}
