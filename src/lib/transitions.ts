export const SLIDE_TRANSITION_VALUES = [
  'fade',
  'ken_burns',
  'slow_sway',
  'warm_dissolve',
  'golden_glaze',
  'silk_veil',
  'linen_part',
  'horizon_unveil',
  'venetian_louvers',
  'glide_up',
  'plate_pan',
  'cellar_depth',
  'zoom_settle',
  'iris_bloom',
  'none',
] as const;

export type SlideTransitionType = (typeof SLIDE_TRANSITION_VALUES)[number];

export interface SlideTransitionOption {
  value: SlideTransitionType;
  label: string;
  description: string;
  durationMs: number;
}

export const SLIDE_TRANSITIONS: SlideTransitionOption[] = [
  {
    value: 'fade',
    label: 'Candlelight Crossfade',
    description: 'Unhurried cross-dissolve with zero black gap',
    durationMs: 2000,
  },
  {
    value: 'ken_burns',
    label: 'Slow Editorial Drift (Ken Burns)',
    description: 'Subtle continuous zoom & pan for dish photography',
    durationMs: 2200,
  },
  {
    value: 'slow_sway',
    label: 'Candlelight Panorama Drift',
    description: 'Reverse cinematic pull-out drift with long blend',
    durationMs: 2400,
  },
  {
    value: 'warm_dissolve',
    label: 'Warm Ember Dissolve',
    description: 'Soft ambient blur & candlelight luminance blend',
    durationMs: 2200,
  },
  {
    value: 'golden_glaze',
    label: 'Golden Hour Glaze',
    description: 'Sunlit champagne highlight bloom settling to clarity',
    durationMs: 2200,
  },
  {
    value: 'silk_veil',
    label: 'Silk Curtain Reveal',
    description: 'Smooth horizontal linen wipe with gentle parallax',
    durationMs: 1900,
  },
  {
    value: 'linen_part',
    label: 'Linen Tablecloth Part',
    description: 'Twin vertical curtains parting from center stage',
    durationMs: 2000,
  },
  {
    value: 'horizon_unveil',
    label: 'Diagonal Velvet Sweep',
    description: 'Crisp 45-degree corner-to-corner editorial unveil',
    durationMs: 2100,
  },
  {
    value: 'venetian_louvers',
    label: 'Anamorphic Cinema Open',
    description: 'Letterbox frame expanding smoothly to full screen',
    durationMs: 1900,
  },
  {
    value: 'glide_up',
    label: 'Sommelier Rise',
    description: 'Graceful upward float settling onto the canvas',
    durationMs: 1800,
  },
  {
    value: 'plate_pan',
    label: 'Tasting Course Glide',
    description: 'Composed dual-layer gallery glide from right to left',
    durationMs: 1900,
  },
  {
    value: 'cellar_depth',
    label: 'Wine Cellar Depth Push',
    description: 'Outgoing slide recedes in depth as the next arrives',
    durationMs: 2100,
  },
  {
    value: 'zoom_settle',
    label: 'Macro Focus Settle',
    description: 'Gentle pull-back into crisp plating detail',
    durationMs: 2000,
  },
  {
    value: 'iris_bloom',
    label: 'Centerpiece Bloom',
    description: 'Radial aperture reveal radiating from center',
    durationMs: 2000,
  },
  {
    value: 'none',
    label: 'Instant Cut',
    description: 'Direct switch with no transition effect',
    durationMs: 0,
  },
];

const TRANSITION_SET = new Set<string>(SLIDE_TRANSITION_VALUES);

export function normalizeTransitionType(
  value: string | null | undefined,
  fallback: SlideTransitionType = 'fade'
): SlideTransitionType {
  if (value && TRANSITION_SET.has(value)) {
    return value as SlideTransitionType;
  }
  return fallback;
}

export function getTransitionMeta(value: string | null | undefined): SlideTransitionOption {
  const normalized = normalizeTransitionType(value, 'fade');
  return SLIDE_TRANSITIONS.find((t) => t.value === normalized) || SLIDE_TRANSITIONS[0];
}
