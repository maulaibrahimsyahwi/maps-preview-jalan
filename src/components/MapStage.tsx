import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ensureMapLibreWorker } from '../engine/maplibreSetup';
import type {
  BasemapStyle,
  ComputedRoute,
  LatLng,
  PlaceResult,
  PlaybackFrame,
} from '../engine/types';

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
  basemapStyle: BasemapStyle;
  isPlaying: boolean;
  speed: number;
  pickMode: 'origin' | 'destination' | null;
  onMapPick: (pos: LatLng) => void;
  onSelectRoute: (index: number) => void;
  onCenterChange?: (center: LatLng) => void;
}

/**
 * Full-viewport MapLibre GL map powered by OpenFreeMap 3D + Esri World Imagery Satellite
 * (both 100% free, zero API keys).
 * Serves two seamless roles:
 * 1. Interactive exploration & click-to-pin origin/destination map before playback.
 * 2. Smooth Satellite / 3D Follow-Cam automatically revealed whenever a road segment
 *    has no street-level photo or when the user chooses Map/Satellite mode.
 */
export function MapStage({
  origin,
  destination,
  routes,
  activeRouteIndex,
  frames,
  currentFrameIndex,
  isFollowCamActive,
  basemapStyle,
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
  const showSatellite = isFollowCamActive && basemapStyle === 'satellite';
  const showSatRef = useRef(showSatellite);
  showSatRef.current = showSatellite;

  // Mount MapLibre map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new maplibregl.Map({
      container,
      style: OPENFREEMAP_LIBERTY_STYLE,
      center: [106.8456, -6.185],
      zoom: 12.2,
      pitch: 32,
      bearing: 0,
      maxPitch: 75,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: 'Esri Satellite · KartaView (CC-BY-SA) · OSRM',
      }),
      'bottom-left',
    );

    map.on('load', () => {
      mapReadyRef.current = true;

      // Find the first vector symbol (street/POI label) layer so Esri Satellite imagery
      // and route ribbons sit cleanly UNDERNEATH crisp, upright, zero-watermark vector labels!
      const styleLayers = map.getStyle()?.layers ?? [];
      const firstSymbolId = styleLayers.find((layer) => layer.type === 'symbol')?.id;

      map.addSource('esri-satellite', {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
      });

      const satVis = showSatRef.current ? 'visible' : 'none';
      map.addLayer(
        {
          id: 'satellite-imagery-layer',
          type: 'raster',
          source: 'esri-satellite',
          layout: { visibility: satVis },
          paint: { 'raster-opacity': 1 },
        },
        firstSymbolId,
      );

      // Route GeoJSON sources sit cleanly above Satellite/3D ground and below street labels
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

      map.addLayer(
        {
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
        },
        firstSymbolId,
      );

      map.addLayer(
        {
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route-base',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#0b1220',
            'line-width': 11,
            'line-opacity': 0.78,
          },
        },
        firstSymbolId,
      );

      map.addLayer(
        {
          id: 'active-route-line',
          type: 'line',
          source: 'active-route-base',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#38bdf8',
            'line-width': 6.5,
            'line-opacity': 0.94,
          },
        },
        firstSymbolId,
      );

      map.addLayer(
        {
          id: 'active-route-covered-line',
          type: 'line',
          source: 'active-route-covered',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#10b981',
            'line-width': 6.8,
            'line-opacity': 0.98,
          },
        },
        firstSymbolId,
      );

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

  // Toggle Satellite vs 3D Vector layers instantaneously
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    const vis = showSatellite ? 'visible' : 'none';
    if (map.getLayer('satellite-imagery-layer')) {
      map.setLayoutProperty('satellite-imagery-layer', 'visibility', vis);
    }
  }, [showSatellite]);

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

  // Draw emerald overlay segments wherever real street photos (KartaView/Mapillary/Google SV) exist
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
      if (frame.photo || frame.googlePano) {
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

  // Animate Satellite / 3D Follow-Cam & live vehicle puck along current playback frame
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
      const duration = isPlaying ? Math.max(180, Math.round(780 / Math.max(0.5, speed))) : 420;
      map.easeTo({
        center: [lng, lat],
        bearing: lookAheadBearing,
        pitch: basemapStyle === 'satellite' ? 62 : 66,
        zoom: basemapStyle === 'satellite' ? 18.4 : 18.1,
        duration,
        easing: (t: number) => t,
      });
    }
  }, [frames, currentFrameIndex, isFollowCamActive, basemapStyle, isPlaying, speed]);

  return (
    <div
      ref={containerRef}
      id="main-map-stage"
      className="map-stage"
      aria-label="Peta interaktif 3D dan Satelit"
    />
  );
}
