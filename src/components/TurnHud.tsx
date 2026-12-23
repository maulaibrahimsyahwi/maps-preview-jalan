import {
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Box,
  Camera,
  Compass,
  Flag,
  Loader2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { formatDistance, formatDuration, formatShotDate } from '../engine/geometry';
import type { ComputedRoute, FrameVisualMode, PlaybackFrame } from '../engine/types';

interface TurnHudProps {
  route: ComputedRoute;
  frame: PlaybackFrame;
  effectiveMode: FrameVisualMode;
  isFreeLook: boolean;
  isResolving: boolean;
  isBuffering: boolean;
  onResetCamera: () => void;
}

function ManeuverIcon({ type, modifier }: { type: string; modifier?: string }) {
  if (type === 'arrive') return <Flag size={20} />;
  if (type === 'roundabout' || type === 'rotary') return <RotateCcw size={20} />;
  switch (modifier) {
    case 'left':
      return <ArrowLeft size={20} />;
    case 'right':
      return <ArrowRight size={20} />;
    case 'slight left':
      return <ArrowUpLeft size={20} />;
    case 'slight right':
      return <ArrowUpRight size={20} />;
    case 'sharp left':
      return <ArrowDownLeft size={20} />;
    case 'sharp right':
      return <ArrowDownRight size={20} />;
    case 'uturn':
      return <Undo2 size={20} />;
    default:
      return <ArrowUp size={20} />;
  }
}

export function TurnHud({
  route,
  frame,
  effectiveMode,
  isFreeLook,
  isResolving,
  isBuffering,
  onResetCamera,
}: TurnHudProps) {
  const currDist = frame.routePoint.distFromStart;
  const remainingDist = Math.max(0, route.distanceMeters - currDist);
  const progressRatio = route.distanceMeters > 0 ? currDist / route.distanceMeters : 0;
  const remainingSec = Math.max(0, route.durationSeconds * (1 - progressRatio));

  // Find current step & next upcoming turn step
  const currentStep = route.steps[frame.routePoint.stepIndex] ?? route.steps[0];
  const nextStep = route.steps[frame.routePoint.stepIndex + 1] ?? null;

  const distToNext = nextStep ? Math.max(0, nextStep.startDistMeters - currDist) : remainingDist;
  const activeDisplayStep =
    nextStep && distToNext <= 220 ? nextStep : currentStep ?? route.steps[0];

  const shotDateLabel = frame.photo?.shotDate ? formatShotDate(frame.photo.shotDate) : '';
  const providerLabel =
    frame.photo?.provider === 'mapillary' ? 'Mapillary' : 'KartaView';

  return (
    <div className="turn-hud-wrap" aria-live="polite">
      <div className="turn-hud">
        <div className="turn-hud__icon" aria-hidden="true">
          <ManeuverIcon
            type={activeDisplayStep?.maneuverType ?? 'continue'}
            modifier={activeDisplayStep?.modifier}
          />
        </div>

        <div className="turn-hud__body">
          <div className="turn-hud__instruction">
            {nextStep && distToNext <= 220 && distToNext > 15 && (
              <span className="turn-hud__dist-lead">{formatDistance(distToNext)} lagi · </span>
            )}
            <span>{activeDisplayStep?.instruction ?? 'Ikuti rute tercepat'}</span>
          </div>

          <div className="turn-hud__sub">
            <span className="mono">Sisa {formatDistance(remainingDist)}</span>
            <span className="sep">•</span>
            <span className="mono">~{formatDuration(remainingSec)}</span>
            <span className="sep">•</span>

            {isBuffering ? (
              <span className="source-pill source-pill--buffering">
                <Loader2 size={11} className="spin" />
                <span>Buffering frame...</span>
              </span>
            ) : effectiveMode === 'sphere360' ? (
              <span className="source-pill source-pill--360">
                <Compass size={11} />
                <span>
                  360° {providerLabel}
                  {shotDateLabel ? ` · ${shotDateLabel}` : ''}
                </span>
              </span>
            ) : effectiveMode === 'dashcam' ? (
              <span className="source-pill source-pill--dashcam">
                <Camera size={11} />
                <span>
                  Dashcam {providerLabel}
                  {shotDateLabel ? ` · ${shotDateLabel}` : ''}
                </span>
              </span>
            ) : (
              <span className="source-pill source-pill--3d">
                <Box size={11} />
                <span>
                  {isResolving && !frame.resolved
                    ? 'Memuat foto jalan...'
                    : '3D Follow-Cam · Segmen tanpa foto'}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      {isFreeLook && effectiveMode === 'sphere360' && (
        <button
          type="button"
          id="btn-reset-camera"
          className="freelook-reset-btn"
          onClick={onResetCamera}
        >
          <Compass size={14} />
          <span>Kunci Kembali ke Arah Jalan</span>
        </button>
      )}
    </div>
  );
}
