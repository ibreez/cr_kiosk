import { describe, expect, it } from 'vitest';
import { hashToken } from '../src/middleware/auth.ts';
import {
  computeSha256,
  parseImageDimensions,
  validateMediaFileHeader,
} from '../src/services/mediaInspector.ts';
import {
  claimTokenHandoff,
  generatePairingCode,
  generateRawDeviceToken,
  storeTokenHandoff,
} from '../src/services/pairingHandoff.ts';
import {
  getLocalTimeParts,
  isTimeInRange,
  resolveActiveScheduleForDevice,
  type SchedulableRule,
} from '../src/services/scheduler.ts';
import {
  createLocalSignedToken,
  verifyLocalSignedToken,
} from '../src/services/storage.ts';

describe('Schedule Resolution Engine (Asia/Male)', () => {
  const outletId = 'outlet-1';
  const deviceId = 'device-1';
  const breakfastId = 'pl-breakfast';
  const lunchId = 'pl-lunch';
  const dinnerId = 'pl-dinner';
  const defaultId = 'pl-default';
  const emergencyId = 'pl-emergency';

  const baseRules: SchedulableRule[] = [
    {
      id: 's-breakfast',
      name: 'Breakfast Promo',
      outletId,
      playlistId: breakfastId,
      deviceId: null,
      startDate: '2026-01-01',
      endDate: null,
      startTime: '08:00',
      endTime: '11:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      priority: 10,
      isActive: true,
      timezone: 'Asia/Male',
    },
    {
      id: 's-lunch',
      name: 'Lunch Buffet',
      outletId,
      playlistId: lunchId,
      deviceId: null,
      startDate: '2026-01-01',
      endDate: null,
      startTime: '11:00',
      endTime: '15:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      priority: 10,
      isActive: true,
      timezone: 'Asia/Male',
    },
    {
      id: 's-dinner',
      name: 'Dinner Specials',
      outletId,
      playlistId: dinnerId,
      deviceId: null,
      startDate: '2026-01-01',
      endDate: null,
      startTime: '18:00',
      endTime: '23:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      priority: 10,
      isActive: true,
      timezone: 'Asia/Male',
    },
  ];

  it('selects breakfast, lunch, dinner, and default fallback at exact Asia/Male times', () => {
    // Asia/Male is UTC+5: 09:30 Asia/Male = 04:30 UTC
    const breakfastNow = new Date('2026-06-15T04:30:00Z');
    expect(getLocalTimeParts(breakfastNow, 'Asia/Male').timeStr).toBe('09:30');
    const resB = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      schedules: baseRules,
      now: breakfastNow,
    });
    expect(resB.playlistId).toBe(breakfastId);
    expect(resB.source).toBe('schedule');

    // 12:15 Asia/Male = 07:15 UTC -> Lunch
    const lunchNow = new Date('2026-06-15T07:15:00Z');
    const resL = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      schedules: baseRules,
      now: lunchNow,
    });
    expect(resL.playlistId).toBe(lunchId);

    // 16:00 Asia/Male = 11:00 UTC -> Outside windows -> Assigned default
    const afternoonNow = new Date('2026-06-15T11:00:00Z');
    const resDefault = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      schedules: baseRules,
      now: afternoonNow,
    });
    expect(resDefault.playlistId).toBe(defaultId);
    expect(resDefault.source).toBe('assigned');

    // 20:00 Asia/Male = 15:00 UTC -> Dinner
    const dinnerNow = new Date('2026-06-15T15:00:00Z');
    const resD = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      schedules: baseRules,
      now: dinnerNow,
    });
    expect(resD.playlistId).toBe(dinnerId);
  });

  it('resolves overlapping schedules by highest priority, then device specificity', () => {
    const overlapping: SchedulableRule[] = [
      ...baseRules,
      {
        id: 's-vip-promo',
        name: 'Chef Table Lunch Override',
        outletId,
        playlistId: 'pl-vip',
        deviceId: null,
        startDate: '2026-01-01',
        endDate: null,
        startTime: '11:30',
        endTime: '14:00',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        priority: 50,
        isActive: true,
        timezone: 'Asia/Male',
      },
      {
        id: 's-device-specific',
        name: 'Counter 1 Specific',
        outletId,
        playlistId: 'pl-counter',
        deviceId,
        startDate: '2026-01-01',
        endDate: null,
        startTime: '11:30',
        endTime: '14:00',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        priority: 50,
        isActive: true,
        timezone: 'Asia/Male',
      },
    ];

    const lunchNow = new Date('2026-06-15T07:15:00Z'); // 12:15 Asia/Male
    const res = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      schedules: overlapping,
      now: lunchNow,
    });
    expect(res.playlistId).toBe('pl-counter');
  });

  it('gives active emergency promotion precedence over schedules', () => {
    const now = new Date('2026-06-15T07:15:00Z');
    const res = resolveActiveScheduleForDevice({
      deviceId,
      outletId,
      assignedPlaylistId: defaultId,
      emergencyPlaylistId: emergencyId,
      emergencyExpiresAt: new Date(now.getTime() + 600_000),
      schedules: baseRules,
      now,
    });
    expect(res.source).toBe('emergency');
    expect(res.playlistId).toBe(emergencyId);
  });

  it('handles overnight time windows correctly', () => {
    expect(isTimeInRange('23:30', '22:00', '02:00')).toBe(true);
    expect(isTimeInRange('01:15', '22:00', '02:00')).toBe(true);
    expect(isTimeInRange('03:00', '22:00', '02:00')).toBe(false);
  });
});

describe('Media Validation, Checksum & Dimension Parsing', () => {
  it('validates real PNG signature and parses width/height', () => {
    const pngBuf = Buffer.alloc(32);
    pngBuf[0] = 0x89;
    pngBuf[1] = 0x50;
    pngBuf[2] = 0x4e;
    pngBuf[3] = 0x47;
    pngBuf.writeUInt32BE(1920, 16);
    pngBuf.writeUInt32BE(1080, 20);

    const check = validateMediaFileHeader(pngBuf, 'image/png', 'menu.png');
    expect(check.valid).toBe(true);
    expect(check.mediaType).toBe('image');

    const dims = parseImageDimensions(pngBuf, '.png');
    expect(dims).toEqual({ width: 1920, height: 1080 });
    expect(computeSha256(pngBuf)).toHaveLength(64);
  });

  it('rejects spoofed executable renamed as .mp4 or .jpg', () => {
    const mzExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00', 'binary');
    const check = validateMediaFileHeader(mzExe, 'video/mp4', 'malware.mp4');
    expect(check.valid).toBe(false);

    const htmlBuf = Buffer.from('<html><script>alert(1)</script></html>');
    const imgCheck = validateMediaFileHeader(htmlBuf, 'image/jpeg', 'xss.jpg');
    expect(imgCheck.valid).toBe(false);
  });
});

describe('Security: Signed URLs & One-Time Pairing Handoff', () => {
  it('verifies valid local signed media tokens and rejects tampered or expired ones', () => {
    const token = createLocalSignedToken('media/promo.mp4', 'video/mp4', 300);
    const verified = verifyLocalSignedToken(token);
    expect(verified).toEqual({ storageKey: 'media/promo.mp4', mimeType: 'video/mp4' });

    const tampered = token.slice(0, -4) + 'XXXX';
    expect(verifyLocalSignedToken(tampered)).toBeNull();

    const expired = createLocalSignedToken('media/promo.mp4', 'video/mp4', -10);
    expect(verifyLocalSignedToken(expired)).toBeNull();
  });

  it('enforces one-time device token handoff and deterministic token hashing', () => {
    const deviceCode = 'KSK-TEST99';
    const pairingCode = generatePairingCode();
    const rawToken = generateRawDeviceToken();

    expect(rawToken.startsWith('ksk_')).toBe(true);
    expect(hashToken(rawToken)).toBe(hashToken(rawToken));

    storeTokenHandoff(deviceCode, pairingCode, rawToken);
    // Wrong pairing code fails
    expect(claimTokenHandoff(deviceCode, 'WRONG1')).toBeNull();
    // Correct pairing code succeeds once
    expect(claimTokenHandoff(deviceCode, pairingCode)).toBe(rawToken);
    // Replay claim fails immediately
    expect(claimTokenHandoff(deviceCode, pairingCode)).toBeNull();
  });
});
