import React, { useEffect, useRef, useState } from 'react';
import { getTransitionMeta, type SlideTransitionType } from '../../lib/transitions';

export interface StageSlide {
  slideKey: string;
  mediaType: 'image' | 'video';
  src: string;
  title?: string;
}

interface SignageSlideStageProps {
  slide: StageSlide;
  transitionType: SlideTransitionType;
  fit?: 'cover' | 'contain';
  videoControls?: boolean;
  onVideoEnded?: () => void;
  onMediaError?: () => void;
}

const TRANSITION_CLASS: Record<SlideTransitionType, string> = {
  fade: 'bs-trans-fade',
  ken_burns: 'bs-trans-ken_burns',
  slow_sway: 'bs-trans-slow_sway',
  warm_dissolve: 'bs-trans-warm_dissolve',
  golden_glaze: 'bs-trans-golden_glaze',
  silk_veil: 'bs-trans-silk_veil',
  linen_part: 'bs-trans-linen_part',
  horizon_unveil: 'bs-trans-horizon_unveil',
  venetian_louvers: 'bs-trans-venetian_louvers',
  glide_up: 'bs-trans-glide_up',
  plate_pan: 'bs-trans-plate_pan',
  cellar_depth: 'bs-trans-cellar_depth',
  zoom_settle: 'bs-trans-zoom_settle',
  iris_bloom: 'bs-trans-iris_bloom',
  none: 'bs-trans-none',
};

const OUTGOING_CLASS: Partial<Record<SlideTransitionType, string>> = {
  plate_pan: 'bs-out-plate_pan',
  cellar_depth: 'bs-out-cellar_depth',
};

/**
 * Dual-layer GPU-composited slide stage for fine-dining digital signage.
 * Keeps the previous slide visible underneath during transitions to eliminate black gaps.
 */
export const SignageSlideStage: React.FC<SignageSlideStageProps> = ({
  slide,
  transitionType,
  fit = 'cover',
  videoControls = false,
  onVideoEnded,
  onMediaError,
}) => {
  const [outgoingSlide, setOutgoingSlide] = useState<StageSlide | null>(null);
  const previousSlideRef = useRef<StageSlide | null>(null);

  useEffect(() => {
    const prev = previousSlideRef.current;
    if (prev && prev.slideKey !== slide.slideKey) {
      const meta = getTransitionMeta(transitionType);
      if (meta.durationMs > 0) {
        setOutgoingSlide(prev);
        const timer = window.setTimeout(() => {
          setOutgoingSlide(null);
        }, meta.durationMs + 60);
        previousSlideRef.current = slide;
        return () => window.clearTimeout(timer);
      }
      setOutgoingSlide(null);
    }
    previousSlideRef.current = slide;
  }, [slide, transitionType]);

  const objectFitClass = fit === 'contain' ? 'object-contain' : 'object-cover';
  const enterClass = TRANSITION_CLASS[transitionType] || 'bs-trans-fade';
  const exitClass = OUTGOING_CLASS[transitionType] || '';
  const driftClass =
    transitionType === 'ken_burns'
      ? 'bs-ken-burns-drift'
      : transitionType === 'slow_sway'
        ? 'bs-slow-sway-drift'
        : '';

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      {outgoingSlide && (
        <div
          key={`out-${outgoingSlide.slideKey}`}
          aria-hidden="true"
          className={`absolute inset-0 z-0 flex items-center justify-center bg-black ${exitClass}`}
        >
          {outgoingSlide.mediaType === 'video' ? (
            <video
              src={outgoingSlide.src}
              muted
              playsInline
              className={`h-full w-full ${objectFitClass}`}
            />
          ) : (
            <img
              src={outgoingSlide.src}
              alt=""
              referrerPolicy="no-referrer"
              className={`h-full w-full ${objectFitClass}`}
            />
          )}
        </div>
      )}

      <div
        key={`in-${slide.slideKey}`}
        className={`absolute inset-0 z-10 flex items-center justify-center bg-black ${enterClass}`}
      >
        {slide.mediaType === 'video' ? (
          <video
            src={slide.src}
            autoPlay
            muted
            playsInline
            controls={videoControls}
            onEnded={onVideoEnded}
            onError={onMediaError}
            className={`h-full w-full ${objectFitClass}`}
          />
        ) : (
          <img
            src={slide.src}
            alt=""
            referrerPolicy="no-referrer"
            onError={onMediaError}
            className={`h-full w-full ${objectFitClass} ${driftClass}`}
          />
        )}
      </div>
    </div>
  );
};
