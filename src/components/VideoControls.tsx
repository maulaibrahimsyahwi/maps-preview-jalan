import { useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerUpRight,
  Layers,
  Loader2,
  Pause,
  Play,
  Satellite,
  Share2,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { formatDistance } from '../engine/geometry';
import type {
  BasemapStyle,
  ComputedRoute,
  ImageryResolutionStats,
  PlaybackFrame,
  ViewMode,
} from '../engine/types';

const SPEED_OPTIONS = [0.5, 1, 2, 4, 8] as const;

interface VideoControlsProps {
  route: ComputedRoute;
  frames: PlaybackFrame[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  speed: number;
  viewMode: ViewMode;
  basemapStyle: BasemapStyle;
  keyTurnsOnly: boolean;
  imageryStats: ImageryResolutionStats | null;
  isSavedFavorite: boolean;
  onTogglePlay: () => void;
  onSeek: (index: number) => void;
  onStep: (delta: number) => void;
  onJumpTurn: (direction: -1 | 1) => void;
  onChangeSpeed: (speed: number) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleBasemap: () => void;
  onToggleKeyTurns: () => void;
  onSaveFavorite: () => void;
  onShareRoute: () => void;
}

export function VideoControls({
  route,
  frames,
  currentIndex,
  isPlaying,
  isBuffering,
  speed,
  viewMode,
  basemapStyle,
  keyTurnsOnly,
  imageryStats,
  isSavedFavorite,
  onTogglePlay,
  onSeek,
  onStep,
  onJumpTurn,
  onChangeSpeed,
  onChangeViewMode,
  onToggleBasemap,
  onToggleKeyTurns,
  onSaveFavorite,
  onShareRoute,
}: VideoControlsProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const totalFrames = frames.length;
  const maxIdx = Math.max(1, totalFrames - 1);
  const progressPct = (currentIndex / maxIdx) * 100;
  const bufferPct = imageryStats?.progressPercent ?? 0;

  const turnMarkers = useMemo(() => {
    if (totalFrames < 2 || route.distanceMeters <= 0) return [];
    return route.steps
      .filter((s) => s.isMajorTurn)
      .map((step) => ({
        stepIndex: step.index,
        pct: Math.min(99, Math.max(1, (step.startDistMeters / route.distanceMeters) * 100)),
        label: step.instruction,
      }));
  }, [route, totalFrames]);

  const coverageStrips = useMemo(() => {
    if (totalFrames < 2) return [];
    const strips: Array<{ left: number; width: number }> = [];
    let startIdx: number | null = null;
    for (let i = 0; i < totalFrames; i++) {
      if (frames[i].photo || frames[i].googlePano) {
        if (startIdx === null) startIdx = i;
      } else if (startIdx !== null) {
        strips.push({
          left: (startIdx / maxIdx) * 100,
          width: Math.max(0.8, ((i - startIdx) / maxIdx) * 100),
        });
        startIdx = null;
      }
    }
    if (startIdx !== null) {
      strips.push({
        left: (startIdx / maxIdx) * 100,
        width: Math.max(0.8, ((totalFrames - startIdx) / maxIdx) * 100),
      });
    }
    return strips;
  }, [frames, totalFrames, maxIdx]);

  const currentFrame = frames[currentIndex];
  const hoveredFrame = hoverIdx !== null ? frames[hoverIdx] : null;
  const hoveredStep = hoveredFrame ? route.steps[hoveredFrame.routePoint.stepIndex] : null;

  const handleShareClick = () => {
    onShareRoute();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="video-controls" aria-label="Kontrol Pemutaran Video Jalan">
      {/* Timeline Scrubber */}
      <div
        className="scrubber-wrap"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * maxIdx));
        }}
      >
        {hoveredFrame && hoverIdx !== null && (
          <div
            className="scrubber-tooltip"
            style={{
              left: `${Math.min(88, Math.max(12, (hoverIdx / maxIdx) * 100))}%`,
            }}
          >
            <span className="mono">{formatDistance(hoveredFrame.routePoint.distFromStart)}</span>
            {hoveredStep?.streetName && <span> · {hoveredStep.streetName}</span>}
          </div>
        )}

        <div className="scrubber-track">
          <div className="scrubber-buffer" style={{ width: `${bufferPct}%` }} />
          {coverageStrips.map((strip, idx) => (
            <div
              key={idx}
              className="scrubber-coverage"
              style={{ left: `${strip.left}%`, width: `${strip.width}%` }}
            />
          ))}
          <div className="scrubber-played" style={{ width: `${progressPct}%` }} />
          {turnMarkers.map((tm) => (
            <span
              key={tm.stepIndex}
              className="scrubber-turn-tick"
              style={{ left: `${tm.pct}%` }}
              title={tm.label}
            />
          ))}
          <div className="scrubber-thumb" style={{ left: `${progressPct}%` }} />
        </div>

        <input
          id="route-timeline-scrubber"
          type="range"
          min={0}
          max={maxIdx}
          value={currentIndex}
          aria-label="Geser posisi perjalanan"
          onChange={(e) => onSeek(Number(e.target.value))}
          className="scrubber-input"
        />
      </div>

      {/* Controls Bar */}
      <div className="controls-row">
        {/* Left: distance & frame telemetry */}
        <div className="controls-left">
          <span className="mono controls-dist">
            {formatDistance(currentFrame?.routePoint.distFromStart ?? 0)}
            <span className="controls-dist__total">
              {' '}
              / {formatDistance(route.distanceMeters)}
            </span>
          </span>
        </div>

        {/* Center: transport buttons */}
        <div className="controls-transport">
          <button
            type="button"
            id="btn-prev-turn"
            className="ctrl-btn"
            title="Lompat ke belokan sebelumnya"
            aria-label="Belokan sebelumnya"
            onClick={() => onJumpTurn(-1)}
          >
            <SkipBack size={15} />
          </button>

          <button
            type="button"
            id="btn-step-back"
            className="ctrl-btn"
            title="Mundur 1 titik (←)"
            aria-label="Mundur satu frame"
            onClick={() => onStep(-1)}
          >
            <ChevronLeft size={17} />
          </button>

          <button
            type="button"
            id="btn-play-pause"
            className="play-btn"
            title={
              isBuffering
                ? 'Sedang buffering frame berikutnya (klik untuk jeda)'
                : isPlaying
                  ? 'Jeda (Spasi)'
                  : 'Putar Otomatis (Spasi)'
            }
            aria-label={isPlaying ? 'Jeda' : 'Putar'}
            onClick={onTogglePlay}
          >
            {isPlaying && isBuffering ? (
              <Loader2 size={18} className="spin" />
            ) : isPlaying ? (
              <Pause size={18} />
            ) : (
              <Play size={18} />
            )}
          </button>

          <button
            type="button"
            id="btn-step-forward"
            className="ctrl-btn"
            title="Maju 1 titik (→)"
            aria-label="Maju satu frame"
            onClick={() => onStep(1)}
          >
            <ChevronRight size={17} />
          </button>

          <button
            type="button"
            id="btn-next-turn"
            className="ctrl-btn"
            title="Lompat ke belokan berikutnya"
            aria-label="Belokan berikutnya"
            onClick={() => onJumpTurn(1)}
          >
            <SkipForward size={15} />
          </button>
        </div>

        {/* Right: speed, view modes, key turns, favorite & share */}
        <div className="controls-right">
          <div className="speed-group" role="group" aria-label="Kecepatan putar">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                className={`speed-pill ${speed === sp ? 'is-active' : ''}`}
                onClick={() => onChangeSpeed(sp)}
              >
                {sp}x
              </button>
            ))}
          </div>

          <button
            type="button"
            id="btn-toggle-key-turns"
            className={`mode-toggle-btn ${keyTurnsOnly ? 'is-active' : ''}`}
            title="Hanya putar area belokan penting (melewati jalan lurus panjang)"
            onClick={onToggleKeyTurns}
          >
            <CornerUpRight size={14} />
            <span className="hide-sm">Belokan</span>
          </button>

          <button
            type="button"
            id="btn-toggle-view-mode"
            className={`mode-toggle-btn ${viewMode === 'map3d' ? 'is-active' : ''}`}
            title={
              viewMode === 'map3d'
                ? 'Sedang Mode Peta/Satelit Penuh — klik untuk kembali ke Auto Foto Jalan'
                : 'Sedang Auto Foto Jalan — klik untuk Mode Peta/Satelit Penuh'
            }
            onClick={() => onChangeViewMode(viewMode === 'map3d' ? 'hybrid' : 'map3d')}
          >
            {viewMode === 'map3d' ? (
              basemapStyle === 'satellite' ? (
                <Satellite size={14} />
              ) : (
                <Box size={14} />
              )
            ) : (
              <Layers size={14} />
            )}
            <span className="hide-sm">
              {viewMode === 'map3d'
                ? basemapStyle === 'satellite'
                  ? 'Satelit'
                  : '3D'
                : 'Hybrid'}
            </span>
          </button>

          <button
            type="button"
            id="btn-toggle-basemap"
            className={`ctrl-btn ${basemapStyle === 'satellite' ? 'is-saved' : ''}`}
            title={
              basemapStyle === 'satellite'
                ? 'Fallback sedang Satelit Nyata — klik untuk ganti ke Peta 3D'
                : 'Fallback sedang Peta 3D — klik untuk ganti ke Satelit Nyata'
            }
            aria-label="Ganti layer Satelit atau Peta 3D"
            onClick={onToggleBasemap}
          >
            {basemapStyle === 'satellite' ? <Satellite size={15} /> : <Box size={15} />}
          </button>

          <button
            type="button"
            id="btn-save-favorite"
            className={`ctrl-btn ${isSavedFavorite ? 'is-saved' : ''}`}
            title={isSavedFavorite ? 'Tersimpan di Favorit' : 'Simpan Rute ke Favorit'}
            aria-label="Simpan rute ke favorit"
            onClick={onSaveFavorite}
          >
            {isSavedFavorite ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
          </button>

          <button
            type="button"
            id="btn-share-route"
            className="ctrl-btn"
            title="Salin tautan rute"
            aria-label="Bagikan rute"
            onClick={handleShareClick}
          >
            {copied ? <Check size={15} /> : <Share2 size={15} />}
          </button>
        </div>
      </div>
    </section>
  );
}
