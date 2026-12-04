export interface SchedulableRule {
  id: string;
  name: string;
  outletId: string;
  playlistId: string;
  deviceId: string | null;
  startDate: string; // YYYY-MM-DD
  endDate: string | null;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  daysOfWeek: number[]; // 0 (Sun) - 6 (Sat)
  priority: number;
  isActive: boolean;
  timezone: string;
  updatedAt?: string | Date;
}

export interface LocalTimeParts {
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm
  weekday: number; // 0..6
  timezone: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function resolveIanaTimezone(timezone: string): string {
  const cleaned = timezone.trim();
  if (cleaned.toLowerCase() === 'asia/male' || cleaned.toLowerCase() === 'asia/malé') {
    return 'Indian/Maldives';
  }
  return cleaned || 'Indian/Maldives';
}

export function getLocalTimeParts(now: Date = new Date(), timezone = 'Asia/Male'): LocalTimeParts {
  const ianaTz = resolveIanaTimezone(timezone);
  let parts: Intl.DateTimeFormatPart[];
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    });
    parts = formatter.formatToParts(now);
  } catch {
    // Fallback to fixed UTC+5 (Maldives standard time) if an environment lacks full ICU
    const shifted = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    const yyyy = shifted.getUTCFullYear();
    const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(shifted.getUTCDate()).padStart(2, '0');
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const min = String(shifted.getUTCMinutes()).padStart(2, '0');
    return {
      dateStr: `${yyyy}-${mm}-${dd}`,
      timeStr: `${hh}:${min}`,
      weekday: shifted.getUTCDay(),
      timezone,
    };
  }

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  let hour = get('hour');
  if (hour === '24') hour = '00';
  const minute = get('minute');
  const weekdayShort = get('weekday');

  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hour}:${minute}`,
    weekday: WEEKDAY_MAP[weekdayShort] ?? now.getDay(),
    timezone,
  };
}

export function isTimeInRange(currentHHmm: string, startHHmm: string, endHHmm: string): boolean {
  if (startHHmm === endHHmm) return true;
  if (startHHmm < endHHmm) {
    return currentHHmm >= startHHmm && currentHHmm < endHHmm;
  }
  // Overnight window (e.g. 22:00 to 02:00)
  return currentHHmm >= startHHmm || currentHHmm < endHHmm;
}

export function resolveActiveScheduleForDevice(params: {
  deviceId: string;
  outletId: string | null;
  assignedPlaylistId: string | null;
  emergencyPlaylistId?: string | null;
  emergencyExpiresAt?: string | Date | null;
  schedules: SchedulableRule[];
  now?: Date;
  fallbackTimezone?: string;
}): {
  source: 'emergency' | 'schedule' | 'assigned' | 'none';
  playlistId: string | null;
  matchedSchedule: SchedulableRule | null;
  localTime: LocalTimeParts;
} {
  const now = params.now ?? new Date();
  const tz = params.fallbackTimezone || 'Asia/Male';
  const localTime = getLocalTimeParts(now, tz);

  // 1. Emergency promo override takes top precedence while unexpired
  if (params.emergencyPlaylistId) {
    const exp = params.emergencyExpiresAt ? new Date(params.emergencyExpiresAt) : null;
    if (!exp || exp.getTime() > now.getTime()) {
      return {
        source: 'emergency',
        playlistId: params.emergencyPlaylistId,
        matchedSchedule: null,
        localTime,
      };
    }
  }

  // 2. Evaluate matching active schedules
  const matching = params.schedules.filter((s) => {
    if (!s.isActive) return false;

    const matchesScope =
      s.deviceId === params.deviceId ||
      (s.deviceId === null && params.outletId !== null && s.outletId === params.outletId);
    if (!matchesScope) return false;

    const ruleLocal = s.timezone === tz ? localTime : getLocalTimeParts(now, s.timezone || tz);

    if (ruleLocal.dateStr < s.startDate) return false;
    if (s.endDate && ruleLocal.dateStr > s.endDate) return false;
    if (!s.daysOfWeek.includes(ruleLocal.weekday)) return false;
    if (!isTimeInRange(ruleLocal.timeStr, s.startTime, s.endTime)) return false;

    return true;
  });

  if (matching.length > 0) {
    matching.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      // Device-specific schedule beats outlet-wide schedule at equal priority
      const aSpecific = a.deviceId === params.deviceId ? 1 : 0;
      const bSpecific = b.deviceId === params.deviceId ? 1 : 0;
      if (bSpecific !== aSpecific) return bSpecific - aSpecific;
      const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return bTime - aTime;
    });

    return {
      source: 'schedule',
      playlistId: matching[0].playlistId,
      matchedSchedule: matching[0],
      localTime,
    };
  }

  // 3. Default assigned playlist
  if (params.assignedPlaylistId) {
    return {
      source: 'assigned',
      playlistId: params.assignedPlaylistId,
      matchedSchedule: null,
      localTime,
    };
  }

  return {
    source: 'none',
    playlistId: null,
    matchedSchedule: null,
    localTime,
  };
}
