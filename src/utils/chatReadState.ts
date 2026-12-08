import { ChatChannel, ChatMessage } from '../types';

const CHAT_READ_STORAGE_PREFIX = 'rafinha_chat_read_v1_';

export type ChatReadMap = Record<string, number>;

export function getMessageTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (ts instanceof Date) return ts.getTime();
  const maybeObj = ts as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
  if (typeof maybeObj.toMillis === 'function') {
    return maybeObj.toMillis() || 0;
  }
  if (typeof maybeObj.toDate === 'function') {
    return maybeObj.toDate().getTime() || 0;
  }
  if (typeof maybeObj.seconds === 'number' && Number.isFinite(maybeObj.seconds)) {
    return maybeObj.seconds * 1000;
  }
  return 0;
}

export function formatChatMessageDateTime(ts: unknown): string {
  const ms = getMessageTimestampMs(ts);
  if (!ms) return 'Enviando...';
  const d = new Date(ms);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} - ${hours}:${minutes}`;
}

export function getChatThreadKey(channel: ChatChannel, threadUserId: string): string {
  return `${channel}:${threadUserId}`;
}

export function loadChatReadMap(viewerUid: string): ChatReadMap {
  if (!viewerUid) return {};
  try {
    const raw = localStorage.getItem(`${CHAT_READ_STORAGE_PREFIX}${viewerUid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: ChatReadMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        result[k] = v;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveChatReadMap(viewerUid: string, map: ChatReadMap): void {
  if (!viewerUid) return;
  try {
    localStorage.setItem(`${CHAT_READ_STORAGE_PREFIX}${viewerUid}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function countUnreadChatMessages(
  messages: ChatMessage[],
  viewerUid: string,
  readMap: ChatReadMap,
  filter?: {
    channel?: ChatChannel;
    threadUserId?: string;
  }
): number {
  if (!viewerUid) return 0;
  let count = 0;
  for (const m of messages) {
    if (filter?.channel && m.channel !== filter.channel) continue;
    if (filter?.threadUserId && m.threadUserId !== filter.threadUserId) continue;
    if (m.senderId === viewerUid) continue;
    const msgMs = getMessageTimestampMs(m.createdAt);
    if (!msgMs) continue;
    const key = getChatThreadKey(m.channel, m.threadUserId);
    const lastReadMs = readMap[key] || 0;
    if (msgMs > lastReadMs) {
      count += 1;
    }
  }
  return count;
}

export function getLatestThreadMessageMs(
  messages: ChatMessage[],
  channel: ChatChannel,
  threadUserId: string
): number {
  let maxMs = 0;
  for (const m of messages) {
    if (m.channel !== channel || m.threadUserId !== threadUserId) continue;
    const ms = getMessageTimestampMs(m.createdAt);
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs;
}
