import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DashcamViewer } from './components/DashcamViewer';
import { MapStage } from './components/MapStage';
import { SearchOverlay } from './components/SearchOverlay';
import { SphereViewer360 } from './components/SphereViewer360';
import { SyncedMinimap } from './components/SyncedMinimap';
import { TurnHud } from './components/TurnHud';
import { VideoControls } from './components/VideoControls';
import { reverseGeocode } from './engine/geocoder';
import { FramePreloader, resolveRouteImagery } from './engine/imageryProvider';
import { computeFastestRoutes } from './engine/router';
import {
  buildShareUrl,
  loadFavorites,
  loadSettings,
  parseShareUrl,
  saveFavorites,
  saveSettings,
} from './engine/storage';
import type {
  AppSettings,
  ComputedRoute,
  FavoriteRoute,
  FrameVisualMode,
  ImageryResolutionStats,
  LatLng,
  PlaceResult,
  PlaybackFrame,
  TravelMode,
  ViewMode,
} from './engine/types';

export function App() {
  const [origin, setOrigin] = useState<PlaceResult | null>(null);
  const [destination, setDestination] = useState<PlaceResult | null>(null);
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');

  const [routes, setRoutes] = useState<ComputedRoute[]>([]);
  const [activeRouteIndex, setActiveRouteIndex] = useState(0);
  const [isRouting, setIsRouting] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [frames, setFrames] = useState<PlaybackFrame[]>([]);
  const [imageryStats, setImageryStats] = useState<ImageryResolutionStats | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [viewMode, setViewMode] = useState<ViewMode>('hybrid');
  const [keyTurnsOnly, setKeyTurnsOnly] = useState(false);
  const [isFreeLook, setIsFreeLook] = useState(false);

  const [pickMode, setPickMode] = useState<'origin' | 'destination' | null>(null);
  const [mapCenter, setMapCenter] = useState<LatLng>({ lat: -6.185, lng: 106.8456 });
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteRoute[]>(() => loadFavorites());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [toast, setToast] = useState<string | null>(null);

  // Remember latest loaded 360° & dashcam photos so viewers stay warm without flicker
  const [lastSpherePhoto, setLastSpherePhoto] = useState<{
    id: string;
    url: string;
    fallbackUrl: string;
    heading: number | null;
  } | null>(null);
  const [lastDashcamPhoto, setLastDashcamPhoto] = useState<{
    id: string;
    url: string;
    fallbackUrl: string;
  } | null>(null);
  const [failedPhotoIds, setFailedPhotoIds] = useState<Set<string>>(() => new Set());

  const [preloader] = useState<FramePreloader>(() => new FramePreloader());
  const routeAbortRef = useRef<AbortController | null>(null);
  const imageryAbortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const autoPlayTriggeredRef = useRef(false);

  const activeRoute = routes[activeRouteIndex] ?? null;
  const activeFrame = frames[currentIndex] ?? null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const handlePhotoFailed = useCallback((photoId: string) => {
    setFailedPhotoIds((prev) => {
      if (prev.has(photoId)) return prev;
      const next = new Set(prev);
      next.add(photoId);
      return next;
    });
  }, []);

  // Determine effective visual mode for current frame (automatically falls back to 3D on failed CDN photos)
  const effectiveMode: FrameVisualMode = useMemo(() => {
    if (!activeFrame) return 'map3d';
    if (viewMode === 'map3d') return 'map3d';
    if (!activeFrame.photo || failedPhotoIds.has(activeFrame.photo.id)) return 'map3d';
    return activeFrame.photo.projection === 'SPHERE' ? 'sphere360' : 'dashcam';
  }, [activeFrame, viewMode, failedPhotoIds]);

  // Keep warm photo refs updated
  useEffect(() => {
    if (!activeFrame?.photo || failedPhotoIds.has(activeFrame.photo.id)) return;
    if (activeFrame.photo.projection === 'SPHERE') {
      setLastSpherePhoto({
        id: activeFrame.photo.id,
        url: activeFrame.photo.imageUrl,
        fallbackUrl: activeFrame.photo.thumbUrl,
        heading: activeFrame.photo.heading,
      });
    } else {
      setLastDashcamPhoto({
        id: activeFrame.photo.id,
        url: activeFrame.photo.imageUrl,
        fallbackUrl: activeFrame.photo.thumbUrl,
      });
    }
  }, [activeFrame, failedPhotoIds]);

  // Start resolving street imagery whenever activeRoute or settings change
  const startImageryResolution = useCallback(
    (route: ComputedRoute, currentSettings: AppSettings) => {
      imageryAbortRef.current?.abort();
      const ctrl = new AbortController();
      imageryAbortRef.current = ctrl;

      preloader.clear();
      setFailedPhotoIds(new Set());
      setCurrentIndex(0);
      setIsFreeLook(false);
      setIsBuffering(false);
      autoPlayTriggeredRef.current = false;

      // Seed skeleton frames immediately so minimap & 3D follow-cam work instantly
      const skeleton: PlaybackFrame[] = route.sampledPoints.map((pt, idx) => ({
        index: idx,
        routePoint: pt,
        photo: null,
        mode: 'map3d',
        resolved: false,
      }));
      setFrames(skeleton);

      resolveRouteImagery({
        sampledPoints: route.sampledPoints,
        prefer360: currentSettings.prefer360,
        imageQuality: currentSettings.imageQuality,
        mapillaryToken: currentSettings.mapillaryToken,
        signal: ctrl.signal,
        onUpdate: (updatedFrames, stats) => {
          setFrames(updatedFrames);
          setImageryStats(stats);

          // Pre-buffer the very first few street photos immediately before starting auto-play
          if (
            !autoPlayTriggeredRef.current &&
            (stats.photoMatchedPoints >= 3 || stats.progressPercent >= 25 || !stats.isResolving)
          ) {
            autoPlayTriggeredRef.current = true;
            const firstPhotos = updatedFrames
              .slice(0, 12)
              .filter((f) => f.photo)
              .slice(0, 3);

            if (firstPhotos.length > 0) {
              setIsBuffering(true);
              Promise.all(
                firstPhotos.map((f) =>
                  preloader.waitForReady(f.photo!.imageUrl, f.photo!.thumbUrl, 2600),
                ),
              ).finally(() => {
                if (!ctrl.signal.aborted) {
                  setIsBuffering(false);
                  setIsPlaying(true);
                }
              });
            } else {
              setIsPlaying(true);
            }
          }
        },
      });
    },
    [preloader],
  );

  // Compute fastest + alternative routes for ANY origin/destination globally
  const runRouteCalculation = useCallback(
    async (orig: PlaceResult, dest: PlaceResult, mode: TravelMode) => {
      routeAbortRef.current?.abort();
      imageryAbortRef.current?.abort();

      const ctrl = new AbortController();
      routeAbortRef.current = ctrl;

      setIsRouting(true);
      setRouteError(null);
      setIsPlaying(false);
      setIsBuffering(false);
      setPickMode(null);

      try {
        const computed = await computeFastestRoutes(
          { lat: orig.lat, lng: orig.lng },
          { lat: dest.lat, lng: dest.lng },
          mode,
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;

        setRoutes(computed);
        setActiveRouteIndex(0);
        setSearchCollapsed(true);
        startImageryResolution(computed[0], settings);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setRouteError((err as Error).message || 'Gagal menghitung rute.');
      } finally {
        if (!ctrl.signal.aborted) setIsRouting(false);
      }
    },
    [settings, startImageryResolution],
  );

  // Load shared route from URL query string on initial page open
  useEffect(() => {
    const shared = parseShareUrl();
    if (!shared) return;
    setOrigin(shared.origin);
    setDestination(shared.destination);
    setTravelMode(shared.mode);
    runRouteCalculation(shared.origin, shared.destination, shared.mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
      imageryAbortRef.current?.abort();
      preloader.clear();
    };
  }, [preloader]);

  // Ordered video buffer: keep up to 20 upcoming frames pre-decoded in strict playback order
  useEffect(() => {
    if (frames.length === 0) return;
    const ordered: Array<{ url: string; fallbackUrl?: string }> = [];
    for (let offset = 0; offset <= 20; offset++) {
      const f = frames[currentIndex + offset];
      if (f?.photo?.imageUrl && !failedPhotoIds.has(f.photo.id)) {
        ordered.push({ url: f.photo.imageUrl, fallbackUrl: f.photo.thumbUrl });
      }
    }
    preloader.preloadOrdered(ordered);
  }, [frames, currentIndex, preloader, failedPhotoIds]);

  // Buffer-aware playback engine: NEVER skips past a frame before its lightweight WebP is ready
  useEffect(() => {
    if (!isPlaying || frames.length < 2) {
      setIsBuffering(false);
      return;
    }

    let cancelled = false;
    const current = frames[currentIndex];
    const hasPhoto =
      Boolean(current?.photo) &&
      !failedPhotoIds.has(current.photo!.id) &&
      viewMode !== 'map3d';
    const baseMs = hasPhoto ? 760 : 420;
    const intervalMs = Math.max(140, Math.round(baseMs / Math.max(0.5, speed)));

    // Compute exact next index before waiting
    const computeNextIndex = (): number | null => {
      if (currentIndex >= frames.length - 1) return null;
      const next = currentIndex + 1;
      if (keyTurnsOnly && !frames[next]?.routePoint.isNearTurn) {
        for (let j = next + 1; j < frames.length; j++) {
          if (frames[j].routePoint.isNearTurn) return j;
        }
        return frames.length - 1;
      }
      return next;
    };

    const timer = window.setTimeout(async () => {
      if (cancelled) return;

      const nextIdx = computeNextIndex();
      if (nextIdx === null) {
        setIsPlaying(false);
        setIsBuffering(false);
        showToast('Perjalanan selesai — Anda telah tiba di tujuan');
        return;
      }

      const nextFrame = frames[nextIdx];
      const nextPhoto =
        viewMode !== 'map3d' &&
        nextFrame?.photo &&
        !failedPhotoIds.has(nextFrame.photo.id)
          ? nextFrame.photo
          : null;

      if (nextPhoto && !preloader.isReady(nextPhoto.imageUrl)) {
        setIsBuffering(true);
        const loaded = await preloader.waitForReady(
          nextPhoto.imageUrl,
          nextPhoto.thumbUrl,
          3200,
        );
        if (cancelled) return;
        setIsBuffering(false);

        if (!loaded) {
          handlePhotoFailed(nextPhoto.id);
        }
      }

      if (!cancelled) {
        setCurrentIndex(nextIdx);
      }
    }, intervalMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isPlaying,
    frames,
    currentIndex,
    speed,
    viewMode,
    keyTurnsOnly,
    failedPhotoIds,
    preloader,
    handlePhotoFailed,
    showToast,
  ]);

  // Select alternative route
  const handleSelectRoute = useCallback(
    (idx: number) => {
      const chosen = routes[idx];
      if (!chosen || idx === activeRouteIndex) return;
      setActiveRouteIndex(idx);
      setIsPlaying(false);
      startImageryResolution(chosen, settings);
    },
    [routes, activeRouteIndex, settings, startImageryResolution],
  );

  // Change travel mode — immediately recompute if a route is already active
  const handleChangeTravelMode = useCallback(
    (nextMode: TravelMode) => {
      setTravelMode(nextMode);
      if (origin && destination && routes.length > 0) {
        runRouteCalculation(origin, destination, nextMode);
      }
    },
    [origin, destination, routes.length, runRouteCalculation],
  );

  // Swap origin & destination
  const handleSwap = useCallback(() => {
    setOrigin(destination);
    setDestination(origin);
    if (origin && destination && routes.length > 0) {
      runRouteCalculation(destination, origin, travelMode);
    }
  }, [origin, destination, routes.length, travelMode, runRouteCalculation]);

  // Pick origin/destination directly on the map anywhere in the world
  const handleMapPick = useCallback(
    async (pos: LatLng) => {
      const target = pickMode;
      if (!target) return;
      setPickMode(null);
      showToast('Mengambil nama alamat titik yang dipilih...');
      const place = await reverseGeocode(pos);
      if (target === 'origin') {
        setOrigin(place);
      } else {
        setDestination(place);
      }
      showToast(
        `${target === 'origin' ? 'Titik Asal (A)' : 'Titik Tujuan (B)'}: ${place.shortName}`,
      );
    },
    [pickMode, showToast],
  );

  // Use browser GPS geolocation for Origin
  const handleUseMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      showToast('Browser Anda tidak mendukung GPS lokasi.');
      return;
    }
    showToast('Mendeteksi lokasi GPS Anda...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const place = await reverseGeocode({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setOrigin(place);
        setMapCenter({ lat: place.lat, lng: place.lng });
        showToast(`Lokasi Anda: ${place.shortName}`);
      },
      () => {
        showToast('Izin lokasi ditolak. Anda bisa ketik alamat atau klik langsung di peta.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }, [showToast]);

  // Jump to next/previous major turn
  const handleJumpTurn = useCallback(
    (direction: -1 | 1) => {
      if (!activeRoute || frames.length === 0) return;
      const currDist = frames[currentIndex]?.routePoint.distFromStart ?? 0;
      const majorSteps = activeRoute.steps.filter((s) => s.isMajorTurn);
      if (majorSteps.length === 0) return;

      let targetDist: number | null = null;
      if (direction === 1) {
        const nextTurn = majorSteps.find((s) => s.startDistMeters > currDist + 45);
        targetDist = nextTurn
          ? Math.max(0, nextTurn.startDistMeters - 30)
          : activeRoute.distanceMeters;
      } else {
        const prevTurns = majorSteps.filter((s) => s.startDistMeters < currDist - 55);
        const prevTurn = prevTurns[prevTurns.length - 1];
        targetDist = prevTurn ? Math.max(0, prevTurn.startDistMeters - 30) : 0;
      }

      if (targetDist === null) return;
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < frames.length; i++) {
        const diff = Math.abs(frames[i].routePoint.distFromStart - targetDist);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      setCurrentIndex(bestIdx);
      setIsFreeLook(false);
    },
    [activeRoute, frames, currentIndex],
  );

  // Favorites & Share
  const isSavedFavorite = useMemo(() => {
    if (!origin || !destination) return false;
    return favorites.some(
      (f) =>
        Math.abs(f.origin.lat - origin.lat) < 0.0005 &&
        Math.abs(f.origin.lng - origin.lng) < 0.0005 &&
        Math.abs(f.destination.lat - destination.lat) < 0.0005 &&
        Math.abs(f.destination.lng - destination.lng) < 0.0005,
    );
  }, [favorites, origin, destination]);

  const handleSaveFavorite = useCallback(() => {
    if (!origin || !destination) return;
    if (isSavedFavorite) {
      showToast('Rute ini sudah ada di daftar Favorit.');
      return;
    }
    const item: FavoriteRoute = {
      id: `fav-${Date.now()}`,
      name: `${origin.shortName} → ${destination.shortName}`,
      origin,
      destination,
      mode: travelMode,
      createdAt: Date.now(),
    };
    const next = [item, ...favorites];
    setFavorites(next);
    saveFavorites(next);
    showToast('Rute berhasil disimpan ke Favorit!');
  }, [origin, destination, isSavedFavorite, travelMode, favorites, showToast]);

  const handleDeleteFavorite = useCallback(
    (id: string) => {
      const next = favorites.filter((f) => f.id !== id);
      setFavorites(next);
      saveFavorites(next);
    },
    [favorites],
  );

  const handleShareRoute = useCallback(() => {
    if (!origin || !destination) return;
    const url = buildShareUrl(origin, destination, travelMode);
    window.history.replaceState({}, '', url);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    showToast('Tautan rute disalin ke clipboard!');
  }, [origin, destination, travelMode, showToast]);

  const handleSaveSettings = useCallback(
    (next: AppSettings) => {
      setSettings(next);
      saveSettings(next);
      showToast('Pengaturan tersimpan.');
      if (activeRoute) {
        startImageryResolution(activeRoute, next);
      }
    },
    [activeRoute, startImageryResolution, showToast],
  );

  const handleSelectPreset = useCallback(
    (orig: PlaceResult, dest: PlaceResult, mode?: TravelMode) => {
      const nextMode = mode ?? travelMode;
      setOrigin(orig);
      setDestination(dest);
      setTravelMode(nextMode);
      runRouteCalculation(orig, dest, nextMode);
    },
    [travelMode, runRouteCalculation],
  );

  // Keyboard shortcuts (Space = Play/Pause, Arrows = Step, Shift+Arrows = Jump Turn, Esc = Cancel Pick)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape' && pickMode) {
        setPickMode(null);
        return;
      }
      if (frames.length === 0) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => {
          if (!p && currentIndex >= frames.length - 1) {
            setCurrentIndex(0);
          }
          return !p;
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) handleJumpTurn(1);
        else setCurrentIndex((i) => Math.min(frames.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) handleJumpTurn(-1);
        else setCurrentIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickMode, frames.length, currentIndex, handleJumpTurn]);

  const isFollowCamActive = Boolean(activeRoute && activeFrame && effectiveMode === 'map3d');
  const showStreetOverlay = Boolean(
    activeRoute && activeFrame && (effectiveMode === 'sphere360' || effectiveMode === 'dashcam'),
  );

  return (
    <main className="app-shell">
      {/* Base Layer: Persistent Full-Screen MapLibre 3D Map & Seamless 3D Follow-Cam */}
      <MapStage
        origin={origin}
        destination={destination}
        routes={routes}
        activeRouteIndex={activeRouteIndex}
        frames={frames}
        currentFrameIndex={currentIndex}
        isFollowCamActive={isFollowCamActive}
        isPlaying={isPlaying}
        speed={speed}
        pickMode={pickMode}
        onMapPick={handleMapPick}
        onSelectRoute={handleSelectRoute}
        onCenterChange={setMapCenter}
      />

      {/* Street-Level Photo Overlay (360° WebGL & Smooth Dashcam Crossfade) */}
      <div
        className={`street-overlay ${showStreetOverlay ? 'is-visible' : ''}`}
        aria-hidden={!showStreetOverlay}
      >
        {lastSpherePhoto && (
          <div
            className={`viewer-layer ${effectiveMode === 'sphere360' ? 'is-active' : ''}`}
          >
            <SphereViewer360
              photoId={lastSpherePhoto.id}
              imageUrl={lastSpherePhoto.url}
              fallbackUrl={lastSpherePhoto.fallbackUrl}
              photoHeading={lastSpherePhoto.heading}
              targetBearing={activeFrame?.routePoint.lookAheadBearing ?? 0}
              isFreeLook={isFreeLook}
              isPlaying={isPlaying}
              preloader={preloader}
              onEnterFreeLook={() => {
                setIsFreeLook(true);
                setIsPlaying(false);
              }}
              onImageFailed={handlePhotoFailed}
            />
          </div>
        )}

        {lastDashcamPhoto && (
          <div
            className={`viewer-layer ${effectiveMode === 'dashcam' ? 'is-active' : ''}`}
          >
            <DashcamViewer
              photoId={lastDashcamPhoto.id}
              imageUrl={lastDashcamPhoto.url}
              fallbackUrl={lastDashcamPhoto.fallbackUrl}
              isPlaying={isPlaying}
              speed={speed}
              preloader={preloader}
              onImageFailed={handlePhotoFailed}
            />
          </div>
        )}
      </div>

      {/* Top-Left Search & Route Planning Overlay */}
      <SearchOverlay
        origin={origin}
        destination={destination}
        travelMode={travelMode}
        routes={routes}
        activeRouteIndex={activeRouteIndex}
        isRouting={isRouting}
        routeError={routeError}
        imageryStats={imageryStats}
        pickMode={pickMode}
        mapCenter={mapCenter}
        isCollapsed={searchCollapsed}
        favorites={favorites}
        settings={settings}
        onSetOrigin={setOrigin}
        onSetDestination={setDestination}
        onSwap={handleSwap}
        onChangeTravelMode={handleChangeTravelMode}
        onComputeRoute={() => {
          if (origin && destination) {
            runRouteCalculation(origin, destination, travelMode);
          }
        }}
        onSelectRoute={handleSelectRoute}
        onTogglePickMode={setPickMode}
        onUseMyLocation={handleUseMyLocation}
        onToggleCollapse={() => setSearchCollapsed((c) => !c)}
        onSelectPreset={handleSelectPreset}
        onDeleteFavorite={handleDeleteFavorite}
        onSaveSettings={handleSaveSettings}
      />

      {/* Top-Center Automotive Turn-by-Turn HUD */}
      {activeRoute && activeFrame && (
        <TurnHud
          route={activeRoute}
          frame={activeFrame}
          effectiveMode={effectiveMode}
          isFreeLook={isFreeLook}
          isResolving={imageryStats?.isResolving ?? false}
          isBuffering={isBuffering}
          onResetCamera={() => setIsFreeLook(false)}
        />
      )}

      {/* Bottom-Right Synced Interactive Minimap (shown during street photo playback) */}
      {activeRoute && frames.length > 0 && (
        <SyncedMinimap
          route={activeRoute}
          frames={frames}
          currentFrameIndex={currentIndex}
          onSeekFrame={(idx) => {
            setCurrentIndex(idx);
            setIsFreeLook(false);
          }}
        />
      )}

      {/* Bottom-Center Video Player Control Bar */}
      {activeRoute && frames.length > 0 && (
        <VideoControls
          route={activeRoute}
          frames={frames}
          currentIndex={currentIndex}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          speed={speed}
          viewMode={viewMode}
          keyTurnsOnly={keyTurnsOnly}
          imageryStats={imageryStats}
          isSavedFavorite={isSavedFavorite}
          onTogglePlay={() => {
            setIsPlaying((prev) => {
              if (!prev) {
                setIsFreeLook(false);
                if (currentIndex >= frames.length - 1) setCurrentIndex(0);
              }
              return !prev;
            });
          }}
          onSeek={(idx) => {
            setCurrentIndex(idx);
            setIsFreeLook(false);
          }}
          onStep={(delta) => {
            setIsPlaying(false);
            setIsFreeLook(false);
            setCurrentIndex((i) => Math.max(0, Math.min(frames.length - 1, i + delta)));
          }}
          onJumpTurn={handleJumpTurn}
          onChangeSpeed={setSpeed}
          onChangeViewMode={setViewMode}
          onToggleKeyTurns={() => {
            setKeyTurnsOnly((k) => {
              const next = !k;
              showToast(
                next
                  ? 'Mode Belokan aktif — melewati jalan lurus panjang secara otomatis'
                  : 'Mode Normal aktif — memutar seluruh jalur',
              );
              return next;
            });
          }}
          onSaveFavorite={handleSaveFavorite}
          onShareRoute={handleShareRoute}
        />
      )}

      {/* Non-intrusive status toast */}
      {toast && (
        <div className="toast-banner" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

export default App;
