export const SLIDE_TRANSITION_VALUES = [
  'fade',
  'ken_burns',
  'warm_dissolve',
  'silk_veil',
  'glide_up',
  'plate_pan',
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
    durationMs: 900,
  },
  {
    value: 'ken_burns',
    label: 'Slow Editorial Drift (Ken Burns)',
    description: 'Subtle continuous zoom & pan for dish photography',
    durationMs: 1100,
  },
  {
    value: 'warm_dissolve',
    label: 'Warm Ember Dissolve',
    description: 'Soft ambient blur & candlelight luminance blend',
    durationMs: 1150,
  },
  {
    value: 'silk_veil',
    label: 'Silk Curtain Reveal',
    description: 'Smooth horizontal linen wipe with gentle parallax',
    durationMs: 950,
  },
  {
    value: 'glide_up',
    label: 'Sommelier Rise',
    description: 'Graceful upward float settling onto the canvas',
    durationMs: 850,
  },
  {
    value: 'plate_pan',
    label: 'Tasting Course Glide',
    description: 'Composed gallery slide from right to left',
    durationMs: 900,
  },
  {
    value: 'zoom_settle',
    label: 'Macro Focus Settle',
    description: 'Gentle pull-back into crisp plating detail',
    durationMs: 1000,
  },
  {
    value: 'iris_bloom',
    label: 'Centerpiece Bloom',
    description: 'Radial aperture reveal radiating from center',
    durationMs: 1000,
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
