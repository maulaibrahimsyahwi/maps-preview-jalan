import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bike,
  Bookmark,
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Footprints,
  Loader2,
  MapPin,
  Navigation,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { QUICK_PRESETS, searchPlaces } from '../engine/geocoder';
import { formatDistance, formatDuration } from '../engine/geometry';
import type {
  AppSettings,
  ComputedRoute,
  FavoriteRoute,
  ImageryResolutionStats,
  LatLng,
  PlaceResult,
  TravelMode,
} from '../engine/types';

interface SearchOverlayProps {
  origin: PlaceResult | null;
  destination: PlaceResult | null;
  travelMode: TravelMode;
  routes: ComputedRoute[];
  activeRouteIndex: number;
  isRouting: boolean;
  routeError: string | null;
  imageryStats: ImageryResolutionStats | null;
  pickMode: 'origin' | 'destination' | null;
  mapCenter: LatLng;
  isCollapsed: boolean;
  favorites: FavoriteRoute[];
  settings: AppSettings;
  onSetOrigin: (place: PlaceResult | null) => void;
  onSetDestination: (place: PlaceResult | null) => void;
  onSwap: () => void;
  onChangeTravelMode: (mode: TravelMode) => void;
  onComputeRoute: () => void;
  onSelectRoute: (index: number) => void;
  onTogglePickMode: (target: 'origin' | 'destination' | null) => void;
  onUseMyLocation: () => void;
  onToggleCollapse: () => void;
  onSelectPreset: (origin: PlaceResult, destination: PlaceResult, mode?: TravelMode) => void;
  onDeleteFavorite: (id: string) => void;
  onSaveSettings: (next: AppSettings) => void;
}

function PlaceInput({
  id,
  label,
  badge,
  badgeClass,
  placeholder,
  value,
  isPicking,
  mapCenter,
  showLocateBtn,
  onSelect,
  onClear,
  onTogglePick,
  onUseMyLocation,
}: {
  id: string;
  label: string;
  badge: string;
  badgeClass: string;
  placeholder: string;
  value: PlaceResult | null;
  isPicking: boolean;
  mapCenter: LatLng;
  showLocateBtn?: boolean;
  onSelect: (place: PlaceResult) => void;
  onClear: () => void;
  onTogglePick: () => void;
  onUseMyLocation?: () => void;
}) {
  const [query, setQuery] = useState(value?.shortName ?? '');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setQuery(value?.shortName ?? '');
  }, [value?.id, value?.shortName]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2 || trimmed === value?.shortName) {
      setResults([]);
      setIsSearching(false);
      setError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setIsSearching(true);
      setError(null);
      try {
        const items = await searchPlaces(trimmed, {
          signal: ctrl.signal,
          biasCenter: mapCenter,
        });
        setResults(items);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError('Gagal mencari lokasi');
          setResults([]);
        }
      } finally {
        setIsSearching(false);
      }
    }, 340);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, open, value?.shortName, mapCenter]);

  return (
    <div className="place-field" ref={wrapRef}>
      <div className="place-field__row">
        <span className={`place-badge ${badgeClass}`} aria-hidden="true">
          {badge}
        </span>
        <div className="place-field__input-wrap">
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <input
            id={id}
            type="text"
            value={query}
            placeholder={placeholder}
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            className="place-input"
          />
          {query && (
            <button
              type="button"
              className="icon-inline-btn"
              title="Hapus"
              aria-label={`Hapus ${label}`}
              onClick={() => {
                setQuery('');
                setResults([]);
                onClear();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {showLocateBtn && onUseMyLocation && (
          <button
            type="button"
            className="field-action-btn"
            title="Gunakan Lokasi GPS Saya"
            aria-label="Gunakan lokasi saya"
            onClick={onUseMyLocation}
          >
            <Crosshair size={15} />
          </button>
        )}

        <button
          type="button"
          className={`field-action-btn ${isPicking ? 'is-active' : ''}`}
          title={`Klik langsung di peta untuk pilih ${label}`}
          aria-label={`Pilih ${label} di peta`}
          onClick={onTogglePick}
        >
          <MapPin size={15} />
        </button>
      </div>

      {open && (isSearching || results.length > 0 || error) && (
        <div className="place-dropdown" role="listbox">
          {isSearching && (
            <div className="place-dropdown__status">
              <Loader2 size={14} className="spin" />
              <span>Mencari lokasi di seluruh dunia...</span>
            </div>
          )}
          {!isSearching && error && (
            <div className="place-dropdown__status is-error">{error}</div>
          )}
          {!isSearching &&
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                role="option"
                className="place-dropdown__item"
                onClick={() => {
                  onSelect(item);
                  setQuery(item.shortName);
                  setOpen(false);
                }}
              >
                <MapPin size={14} className="place-dropdown__icon" />
                <div className="place-dropdown__text">
                  <div className="place-dropdown__title">{item.shortName}</div>
                  {item.subtitle && (
                    <div className="place-dropdown__sub">{item.subtitle}</div>
                  )}
                </div>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

export function SearchOverlay({
  origin,
  destination,
  travelMode,
  routes,
  activeRouteIndex,
  isRouting,
  routeError,
  imageryStats,
  pickMode,
  mapCenter,
  isCollapsed,
  favorites,
  settings,
  onSetOrigin,
  onSetDestination,
  onSwap,
  onChangeTravelMode,
  onComputeRoute,
  onSelectRoute,
  onTogglePickMode,
  onUseMyLocation,
  onToggleCollapse,
  onSelectPreset,
  onDeleteFavorite,
  onSaveSettings,
}: SearchOverlayProps) {
  const [activeTab, setActiveTab] = useState<'route' | 'favorites'>('route');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftProvider, setDraftProvider] = useState(settings.provider);
  const [draftGoogleKey, setDraftGoogleKey] = useState(settings.googleMapsApiKey);
  const [draftToken, setDraftToken] = useState(settings.mapillaryToken);
  const [draftPrefer360, setDraftPrefer360] = useState(settings.prefer360);
  const [draftQuality, setDraftQuality] = useState(settings.imageQuality);
  const [draftBasemap, setDraftBasemap] = useState(settings.fallbackBasemap);

  const activeRoute = routes[activeRouteIndex] ?? null;

  if (isCollapsed && activeRoute) {
    return (
      <aside className="search-collapsed-pill" aria-label="Ringkasan Rute">
        <button
          type="button"
          id="btn-expand-search"
          className="search-collapsed-pill__btn"
          onClick={onToggleCollapse}
        >
          <span className="brand-dot" />
          <span className="search-collapsed-pill__text">
            <strong>{origin?.shortName ?? 'Asal'}</strong>
            <span className="muted-arrow">→</span>
            <strong>{destination?.shortName ?? 'Tujuan'}</strong>
          </span>
          <span className="search-collapsed-pill__meta">
            {formatDistance(activeRoute.distanceMeters)} · {formatDuration(activeRoute.durationSeconds)}
          </span>
          <ChevronDown size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="search-panel" aria-label="Panel Pencarian Rute">
      <header className="search-panel__header">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            <Navigation size={15} />
          </div>
          <div>
            <h1 className="brand-title">JalanView</h1>
            <p className="brand-tagline">
              {settings.provider === 'google' && settings.googleMapsApiKey
                ? 'Mode Google Street View · 360° penuh'
                : 'Preview video jalan otomatis · 100% gratis'}
            </p>
          </div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            id="btn-open-settings"
            className="ghost-icon-btn"
            title="Pengaturan Sumber Foto & Google Street View"
            aria-label="Pengaturan"
            onClick={() => {
              setDraftProvider(settings.provider);
              setDraftGoogleKey(settings.googleMapsApiKey);
              setDraftToken(settings.mapillaryToken);
              setDraftPrefer360(settings.prefer360);
              setDraftQuality(settings.imageQuality);
              setDraftBasemap(settings.fallbackBasemap);
              setSettingsOpen((s) => !s);
            }}
          >
            <Settings size={16} />
          </button>
          {activeRoute && (
            <button
              type="button"
              id="btn-collapse-search"
              className="ghost-icon-btn"
              title="Kecilkan Panel"
              aria-label="Kecilkan panel pencarian"
              onClick={onToggleCollapse}
            >
              <ChevronUp size={16} />
            </button>
          )}
        </div>
      </header>

      {settingsOpen && (
        <div className="settings-drawer">
          <div className="settings-drawer__title">Sumber Street View</div>
          <div className="quality-toggle-row" role="group" aria-label="Pilih sumber Street View">
            <button
              type="button"
              id="btn-provider-free"
              className={`mode-chip ${draftProvider === 'free' ? 'is-active' : ''}`}
              onClick={() => setDraftProvider('free')}
            >
              <span>Gratis (KartaView)</span>
            </button>
            <button
              type="button"
              id="btn-provider-google"
              className={`mode-chip ${draftProvider === 'google' ? 'is-active' : ''}`}
              onClick={() => setDraftProvider('google')}
            >
              <span>Google SV (Key)</span>
            </button>
          </div>

          {draftProvider === 'google' ? (
            <>
              <p className="settings-drawer__desc">
                Cakupan <strong>~99% jalan & gang Indonesia</strong>. Hemat kuota: 1 perjalanan hanya terhitung <strong>1 sesi</strong> dari kuota gratis <strong>5.000 sesi/bulan</strong> Google Maps Platform.
              </p>
              <label className="settings-label" htmlFor="input-google-api-key">
                Google Maps API Key (disimpan lokal di browser saja)
              </label>
              <input
                id="input-google-api-key"
                type="password"
                value={draftGoogleKey}
                onChange={(e) => setDraftGoogleKey(e.target.value)}
                placeholder="AIzaSy..."
                className="settings-input"
              />
              <p className="settings-note">
                Tip: Aktifkan <strong>Maps JavaScript API</strong> di Google Cloud Console & pasang <em>Daily Quota Cap</em> agar selalu aman di batas gratis.
              </p>
            </>
          ) : (
            <>
              <p className="settings-drawer__desc">
                Mode <strong>Cepat</strong> mengompres foto KartaView menjadi ~60–75 KB (WebP) agar lancar diputar seperti video.
              </p>
              <div className="quality-toggle-row" role="group" aria-label="Kualitas foto video">
                <button
                  type="button"
                  className={`mode-chip ${draftQuality === 'fast' ? 'is-active' : ''}`}
                  onClick={() => setDraftQuality('fast')}
                >
                  <span>Cepat (~70 KB)</span>
                </button>
                <button
                  type="button"
                  className={`mode-chip ${draftQuality === 'hd' ? 'is-active' : ''}`}
                  onClick={() => setDraftQuality('hd')}
                >
                  <span>HD (~200 KB)</span>
                </button>
              </div>
              <label className="settings-checkbox">
                <input
                  type="checkbox"
                  checked={draftPrefer360}
                  onChange={(e) => setDraftPrefer360(e.target.checked)}
                />
                <span>Prioritaskan kamera 360° jika tersedia</span>
              </label>
              <label className="settings-label" htmlFor="input-mapillary-token">
                Mapillary Client Token (opsional, gratis tambal celah)
              </label>
              <input
                id="input-mapillary-token"
                type="password"
                value={draftToken}
                onChange={(e) => setDraftToken(e.target.value)}
                placeholder="MLY|..."
                className="settings-input"
              />
            </>
          )}

          <div className="settings-label">Tampilan Area Tanpa Foto Jalan</div>
          <div className="quality-toggle-row" role="group" aria-label="Mode peta cadangan">
            <button
              type="button"
              className={`mode-chip ${draftBasemap === 'satellite' ? 'is-active' : ''}`}
              onClick={() => setDraftBasemap('satellite')}
            >
              <span>Satelit Nyata</span>
            </button>
            <button
              type="button"
              className={`mode-chip ${draftBasemap === 'vector3d' ? 'is-active' : ''}`}
              onClick={() => setDraftBasemap('vector3d')}
            >
              <span>Peta 3D</span>
            </button>
          </div>

          <div className="settings-drawer__actions">
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => setSettingsOpen(false)}
            >
              Batal
            </button>
            <button
              type="button"
              id="btn-save-settings"
              className="btn-primary-sm"
              onClick={() => {
                const cleanGoogleKey = draftGoogleKey.trim();
                onSaveSettings({
                  provider:
                    draftProvider === 'google' && cleanGoogleKey.length > 10
                      ? 'google'
                      : 'free',
                  googleMapsApiKey: cleanGoogleKey,
                  mapillaryToken: draftToken.trim(),
                  prefer360: draftPrefer360,
                  imageQuality: draftQuality,
                  fallbackBasemap: draftBasemap,
                });
                setSettingsOpen(false);
              }}
            >
              Simpan
            </button>
          </div>
        </div>
      )}

      <div className="panel-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'route'}
          className={`panel-tab ${activeTab === 'route' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('route')}
        >
          <Search size={13} />
          <span>Cari Rute</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'favorites'}
          className={`panel-tab ${activeTab === 'favorites' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('favorites')}
        >
          <Bookmark size={13} />
          <span>Favorit ({favorites.length})</span>
        </button>
      </div>

      {activeTab === 'favorites' ? (
        <div className="favorites-list">
          {favorites.length === 0 ? (
            <div className="empty-state">
              Belum ada rute tersimpan. Buat rute lalu klik ikon <strong>Simpan</strong> di kontrol bawah untuk menyimpannya di browser.
            </div>
          ) : (
            favorites.map((fav) => (
              <div key={fav.id} className="fav-item">
                <button
                  type="button"
                  className="fav-item__main"
                  onClick={() => {
                    setActiveTab('route');
                    onSelectPreset(fav.origin, fav.destination, fav.mode);
                  }}
                >
                  <div className="fav-item__name">{fav.name}</div>
                  <div className="fav-item__meta">
                    {fav.origin.shortName} → {fav.destination.shortName}
                  </div>
                </button>
                <button
                  type="button"
                  className="ghost-icon-btn"
                  title="Hapus favorit"
                  aria-label={`Hapus ${fav.name}`}
                  onClick={() => onDeleteFavorite(fav.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          <div className="inputs-stack">
            <PlaceInput
              id="input-origin"
              label="Titik Asal"
              badge="A"
              badgeClass="place-badge--origin"
              placeholder="Ketik asal, alamat, koordinat, atau link Maps..."
              value={origin}
              isPicking={pickMode === 'origin'}
              mapCenter={mapCenter}
              showLocateBtn
              onSelect={onSetOrigin}
              onClear={() => onSetOrigin(null)}
              onTogglePick={() => onTogglePickMode(pickMode === 'origin' ? null : 'origin')}
              onUseMyLocation={onUseMyLocation}
            />

            <button
              type="button"
              id="btn-swap-points"
              className="swap-btn"
              title="Tukar titik asal & tujuan"
              aria-label="Tukar titik asal dan tujuan"
              onClick={onSwap}
            >
              <ArrowUpDown size={13} />
            </button>

            <PlaceInput
              id="input-destination"
              label="Titik Tujuan"
              badge="B"
              badgeClass="place-badge--dest"
              placeholder="Ketik tujuan di kota mana saja..."
              value={destination}
              isPicking={pickMode === 'destination'}
              mapCenter={mapCenter}
              onSelect={onSetDestination}
              onClear={() => onSetDestination(null)}
              onTogglePick={() =>
                onTogglePickMode(pickMode === 'destination' ? null : 'destination')
              }
            />
          </div>

          {pickMode && (
            <div className="pick-banner">
              <MapPin size={14} />
              <span>
                Klik di mana saja pada peta untuk menentukan{' '}
                <strong>{pickMode === 'origin' ? 'Titik Asal (A)' : 'Titik Tujuan (B)'}</strong>
              </span>
              <button
                type="button"
                className="pick-banner__cancel"
                onClick={() => onTogglePickMode(null)}
              >
                Batal
              </button>
            </div>
          )}

          <div className="mode-row" role="group" aria-label="Moda perjalanan">
            {(
              [
                { id: 'driving', label: 'Mobil', Icon: Car },
                { id: 'bike', label: 'Sepeda / Pintas', Icon: Bike },
                { id: 'foot', label: 'Jalan Kaki', Icon: Footprints },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                id={`btn-mode-${id}`}
                className={`mode-chip ${travelMode === id ? 'is-active' : ''}`}
                onClick={() => onChangeTravelMode(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            id="btn-start-route"
            className="primary-cta"
            disabled={!origin || !destination || isRouting}
            onClick={onComputeRoute}
          >
            {isRouting ? (
              <>
                <Loader2 size={16} className="spin" />
                <span>Menghitung Rute Tercepat...</span>
              </>
            ) : (
              <>
                <Navigation size={15} />
                <span>Mulai Preview Video Jalan</span>
              </>
            )}
          </button>

          {routeError && <div className="error-banner">{routeError}</div>}

          {routes.length > 0 && (
            <div className="routes-section">
              <div className="section-label">Pilihan Rute ({routes.length})</div>
              <div className="route-cards">
                {routes.map((route, idx) => {
                  const isActive = idx === activeRouteIndex;
                  return (
                    <button
                      key={route.id}
                      type="button"
                      className={`route-card ${isActive ? 'is-active' : ''}`}
                      onClick={() => onSelectRoute(idx)}
                    >
                      <div className="route-card__top">
                        <span className="route-card__time">
                          {formatDuration(route.durationSeconds)}
                        </span>
                        <span className="route-card__dist">
                          {formatDistance(route.distanceMeters)}
                        </span>
                        {idx === 0 && <span className="fastest-tag">Tercepat</span>}
                      </div>
                      <div className="route-card__summary">via {route.summary}</div>

                      {isActive && imageryStats && (
                        <div className="coverage-meter">
                          <div className="coverage-meter__bar">
                            <div
                              className="coverage-meter__fill"
                              style={{ width: `${imageryStats.coveragePercent}%` }}
                            />
                          </div>
                          <div className="coverage-meter__info">
                            <span>
                              {imageryStats.isResolving
                                ? imageryStats.statusMessage
                                : typeof imageryStats.googleCount === 'number'
                                  ? `Google Street View ${imageryStats.coveragePercent}% (${imageryStats.googleCount} panorama 360°)`
                                  : `Foto jalan ${imageryStats.coveragePercent}% (${imageryStats.sphereCount} 360° · ${imageryStats.dashcamCount} dashcam)`}
                            </span>
                          </div>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {routes.length === 0 && (
            <div className="presets-section">
              <div className="section-label">
                <Sparkles size={12} />
                <span>Contoh Cepat (atau cari alamat di mana saja)</span>
              </div>
              <div className="preset-grid">
                {QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="preset-chip"
                    onClick={() => onSelectPreset(preset.origin, preset.destination)}
                  >
                    <span className="preset-chip__label">{preset.label}</span>
                    <span className="preset-chip__region">{preset.region}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
