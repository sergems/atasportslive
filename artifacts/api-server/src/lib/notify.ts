import { db, notificationsTable, usersTable } from "@workspace/db";
import type { InferInsertModel } from "drizzle-orm";
import type { WebSocket } from "ws";
import { sendPushToUser, sendPushToAll } from "./push";
import { logger } from "./logger";

export const wsClients = new Map<number, WebSocket>();
export const wsStreamClients = new Map<number, Set<WebSocket>>();

export function broadcastToStream(streamId: number, message: object): void {
  const clients = wsStreamClients.get(streamId);
  if (!clients) return;
  const payload = JSON.stringify(message);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(payload);
  }
}

export function broadcastToAll(message: object, excludeUserId?: number): void {
  const payload = JSON.stringify(message);
  for (const [uid, ws] of wsClients.entries()) {
    if (excludeUserId != null && uid === excludeUserId) continue;
    if (ws.readyState === 1) ws.send(payload);
  }
}

type NotificationType = InferInsertModel<typeof notificationsTable>["type"];

export async function notify(
  userId: number,
  type: NotificationType,
  title: string,
  message: string
): Promise<void> {
  const [notification] = await db
    .insert(notificationsTable)
    .values({ userId, type, title, message, read: false })
    .returning();

  const ws = wsClients.get(userId);
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type, title, message, id: notification.id }));
  }

  // Free FCM push to the user's devices (no-op until Firebase is configured).
  void sendPushToUser(userId, {
    title,
    body: message,
    url: "/(tabs)/more/dashboard",
    data: { notificationId: String(notification.id), type },
  });
}

/**
 * Announce that an event has gone live to every user:
 *  - an in-app notification row for each user (bell/inbox on web & mobile),
 *  - a WebSocket toast for users currently online on web,
 *  - an FCM push to every registered mobile device.
 * Callers must only invoke this on an actual transition into "live".
 * Stored with the existing "general" type (no enum migration needed);
 * the realtime/push payload carries type "stream_live".
 */
export async function notifyStreamLive(streamId: number, eventTitle: string): Promise<void> {
  const title = "Live Now";
  const message = `${eventTitle} is live now — tap to watch!`;
  try {
    const users = await db.select({ id: usersTable.id }).from(usersTable);
    for (let i = 0; i < users.length; i += 500) {
      const chunk = users.slice(i, i + 500);
      if (!chunk.length) continue;
      await db.insert(notificationsTable).values(
        chunk.map((u) => ({ userId: u.id, type: "general" as const, title, message, read: false }))
      );
    }
  } catch (err) {
    logger.error({ err, streamId }, "Failed to create go-live in-app notifications");
  }

  broadcastToAll({ type: "stream_live", title, message, streamId });

  void sendPushToAll({
    title: "Live now — don't miss it!",
    body: message,
    url: "/(tabs)/live",
    data: { type: "stream_live", streamId: String(streamId) },
  });
}
