import { db } from '../db/index.ts';
import { activityLogs } from '../db/schema.ts';

export async function recordActivity(params: {
  actorUserId?: string | null;
  actorEmail?: string | null;
  deviceId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    const inserted = await db
      .insert(activityLogs)
      .values({
        actorUserId: params.actorUserId ?? null,
        actorEmail: params.actorEmail ?? null,
        deviceId: params.deviceId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        details: params.details ?? {},
        ipAddress: params.ipAddress ?? null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Failed to write activity log:', error);
    return null;
  }
}
