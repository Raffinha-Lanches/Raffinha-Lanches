import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  proto,
  useMultiFileAuthState,
  type Chat,
  type Contact,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import { execFile } from 'child_process';
import crypto from 'crypto';
import type { Response } from 'express';
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_ROOT = path.resolve(__dirname, '.whatsapp-session');
const AUTH_DIR = path.join(SESSION_ROOT, 'auth');
const STORE_FILE = path.join(SESSION_ROOT, 'store.json');
const MEDIA_DIR = path.join(SESSION_ROOT, 'media');

export type WaConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error';

export interface WaConnectedUser {
  id: string;
  phone: string;
  name: string;
  profilePicUrl?: string | null;
}

export interface WaChatSummary {
  jid: string;
  phone: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageText: string;
  lastMessageTimestamp: number;
  lastMessageFromMe: boolean;
  profilePicUrl?: string | null;
}

export interface WaChatMessage {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'other';
  timestamp: number;
  status?: 'pending' | 'sent' | 'delivered' | 'read';
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaFileName?: string;
  mediaDurationSec?: number;
  isVoiceNote?: boolean;
  caption?: string;
}

export interface WaSessionStatusPayload {
  status: WaConnectionStatus;
  qr: string | null;
  qrDataUrl: string | null;
  qrGeneratedAt: number | null;
  connectedUser: WaConnectedUser | null;
  lastError: string | null;
  chatsCount: number;
}

interface PersistedStoreData {
  chats: Record<string, WaChatSummary>;
  messages: Record<string, WaChatMessage[]>;
  contacts: Record<string, { name?: string; notify?: string; verifiedName?: string }>;
  lidToPn: Record<string, string>;
}

const MAX_MESSAGES_PER_CHAT = 150;
const MAX_CHATS_STORED = 200;
const MAX_RAW_MEDIA_CACHE = 1500;
const MAX_MEDIA_UPLOAD_BYTES = 16 * 1024 * 1024;

let sock: WASocket | null = null;
let connectionStatus: WaConnectionStatus = 'disconnected';
let currentQr: string | null = null;
let currentQrDataUrl: string | null = null;
let currentQrGeneratedAt: number | null = null;
let connectedUser: WaConnectedUser | null = null;
let lastError: string | null = null;
let connectInFlight: Promise<WaSessionStatusPayload> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let saveStoreTimer: ReturnType<typeof setTimeout> | null = null;
let isExplicitDisconnect = false;
let socketGeneration = 0;

const chatsMap = new Map<string, WaChatSummary>();
const messagesMap = new Map<string, WaChatMessage[]>();
const contactsMap = new Map<
  string,
  { name?: string; notify?: string; verifiedName?: string }
>();
const lidToPnMap = new Map<string, string>();
const avatarCache = new Map<string, { url: string | null; fetchedAt: number }>();
const rawMediaMessagesMap = new Map<string, WAMessage>();
const mediaDownloadInFlight = new Map<string, Promise<WaChatMessage | null>>();
const sseClients = new Set<Response>();

function ensureSessionDirs(): void {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

function getRawMediaKey(jid: string, msgId: string): string {
  return `${jid}::${msgId}`;
}

function getExtensionFromMime(mimeType?: string, fallbackExt = '.bin'): string {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpeg' || clean === 'image/jpg') return '.jpg';
  if (clean === 'image/png') return '.png';
  if (clean === 'image/webp') return '.webp';
  if (clean === 'image/gif') return '.gif';
  if (clean === 'audio/ogg' || clean === 'application/ogg') return '.ogg';
  if (clean === 'audio/mpeg' || clean === 'audio/mp3') return '.mp3';
  if (clean === 'audio/mp4' || clean === 'audio/m4a' || clean === 'audio/aac') return '.m4a';
  if (clean === 'audio/webm') return '.webm';
  if (clean === 'audio/wav' || clean === 'audio/x-wav') return '.wav';
  if (clean === 'video/mp4') return '.mp4';
  if (clean === 'video/webm') return '.webm';
  if (clean === 'application/pdf') return '.pdf';
  return fallbackExt;
}

function saveMediaBufferToDisk(
  buffer: Buffer,
  mimeType?: string,
  preferredName?: string
): string {
  ensureSessionDirs();
  let ext = getExtensionFromMime(mimeType, '');
  if (!ext && preferredName) {
    const parsedExt = path.extname(preferredName).toLowerCase().replace(/[^a-z0-9.]/g, '');
    if (parsedExt && parsedExt.length <= 6) ext = parsedExt;
  }
  if (!ext) ext = '.bin';
  const fileName = `wa_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.join(MEDIA_DIR, fileName);
  fs.writeFileSync(fullPath, buffer);
  return `/api/whatsapp/qr/media/${encodeURIComponent(fileName)}`;
}

export function getWaMediaFilePath(fileName: string): string | null {
  const safeName = path.basename(String(fileName || '').trim());
  if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
    return null;
  }
  const fullPath = path.resolve(MEDIA_DIR, safeName);
  if (!fullPath.startsWith(MEDIA_DIR + path.sep) && fullPath !== MEDIA_DIR) {
    return null;
  }
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

function loadPersistedStore(): void {
  try {
    if (!fs.existsSync(STORE_FILE)) return;
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedStoreData>;
    if (parsed.lidToPn) {
      for (const [lid, pn] of Object.entries(parsed.lidToPn)) {
        if (lid && pn) lidToPnMap.set(lid, pn);
      }
    }
    if (parsed.contacts) {
      for (const [jid, contact] of Object.entries(parsed.contacts)) {
        if (jid && contact) contactsMap.set(jid, contact);
      }
    }
    if (parsed.chats) {
      for (const [jid, chat] of Object.entries(parsed.chats)) {
        if (jid && chat) chatsMap.set(jid, chat);
      }
    }
    if (parsed.messages) {
      for (const [jid, list] of Object.entries(parsed.messages)) {
        if (jid && Array.isArray(list)) {
          messagesMap.set(jid, list.slice(-MAX_MESSAGES_PER_CHAT));
        }
      }
    }
    for (const [lid, pn] of lidToPnMap.entries()) {
      mergeLidChatIntoPn(lid, pn);
    }
    for (const [jid, chat] of Array.from(chatsMap.entries())) {
      if (isLidJid(jid)) {
        chatsMap.set(jid, {
          ...chat,
          phone: '',
          name: getBestChatName(jid, chat.name),
        });
      }
    }
  } catch (err) {
    console.warn('Falha ao carregar store local do WhatsApp:', err);
  }
}

function scheduleSaveStore(): void {
  if (saveStoreTimer) return;
  saveStoreTimer = setTimeout(() => {
    saveStoreTimer = null;
    try {
      ensureSessionDirs();
      const sortedChats = Array.from(chatsMap.values())
        .sort((a, b) => b.lastMessageTimestamp - a.lastMessageTimestamp)
        .slice(0, MAX_CHATS_STORED);
      const chatsObj: Record<string, WaChatSummary> = {};
      const msgsObj: Record<string, WaChatMessage[]> = {};
      for (const c of sortedChats) {
        chatsObj[c.jid] = c;
        const msgs = messagesMap.get(c.jid);
        if (msgs && msgs.length > 0) {
          msgsObj[c.jid] = msgs.slice(-MAX_MESSAGES_PER_CHAT);
        }
      }
      const contactsObj: Record<
        string,
        { name?: string; notify?: string; verifiedName?: string }
      > = {};
      for (const [k, v] of contactsMap.entries()) {
        contactsObj[k] = v;
      }
      const lidObj: Record<string, string> = {};
      for (const [k, v] of lidToPnMap.entries()) {
        lidObj[k] = v;
      }
      const payload: PersistedStoreData = {
        chats: chatsObj,
        messages: msgsObj,
        contacts: contactsObj,
        lidToPn: lidObj,
      };
      fs.writeFileSync(STORE_FILE, JSON.stringify(payload), 'utf8');
    } catch (err) {
      console.warn('Falha ao salvar store local do WhatsApp:', err);
    }
  }, 600);
}

loadPersistedStore();

function normalizeJidSafe(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    return jidNormalizedUser(trimmed);
  } catch {
    return trimmed;
  }
}

function isLidJid(jid?: string | null): boolean {
  return Boolean(jid && jid.toLowerCase().endsWith('@lid'));
}

function isRawNumericOrPhoneLabel(value?: string | null): boolean {
  const clean = (value || '').trim();
  if (!clean) return true;
  if (clean === 'Contato WhatsApp') return true;
  return /^\+?[\d\s().-]+$/.test(clean);
}

function isIgnoredJid(jid?: string | null): boolean {
  if (!jid) return true;
  return (
    jid === 'status@broadcast' ||
    jid.endsWith('@broadcast') ||
    jid.endsWith('@newsletter')
  );
}

function formatPhoneFromJid(jid: string): string {
  if (!jid || jid.endsWith('@g.us') || isLidJid(jid) || isIgnoredJid(jid)) {
    return '';
  }
  const userPart = (jid.split('@')[0] || '').split(':')[0].replace(/\D/g, '');
  if (!userPart || userPart.length < 8 || userPart.length > 15) return '';
  if (userPart.startsWith('55') && (userPart.length === 12 || userPart.length === 13)) {
    const ddd = userPart.slice(2, 4);
    const num = userPart.slice(4);
    if (num.length === 9) {
      return `+55 (${ddd}) ${num.slice(0, 5)}-${num.slice(5)}`;
    }
    if (num.length === 8) {
      return `+55 (${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`;
    }
  }
  return `+${userPart}`;
}

function registerLidPnMapping(lidRaw?: string | null, pnRaw?: string | null): boolean {
  if (!lidRaw || !pnRaw) return false;
  const lid = normalizeJidSafe(lidRaw);
  const pnCandidate = pnRaw.includes('@')
    ? pnRaw
    : `${pnRaw.replace(/\D/g, '')}@s.whatsapp.net`;
  const pn = normalizeJidSafe(pnCandidate);
  if (!isLidJid(lid) || !pn.endsWith('@s.whatsapp.net')) return false;

  const alreadyMapped = lidToPnMap.get(lid) === pn;
  lidToPnMap.set(lid, pn);

  const lidContact = contactsMap.get(lid);
  if (lidContact) {
    const pnContact = contactsMap.get(pn) || {};
    contactsMap.set(pn, {
      name: pnContact.name || lidContact.name,
      notify: pnContact.notify || lidContact.notify,
      verifiedName: pnContact.verifiedName || lidContact.verifiedName,
    });
    contactsMap.delete(lid);
  }

  const mergedChat = mergeLidChatIntoPn(lid, pn);
  return !alreadyMapped || mergedChat;
}

function resolveCanonicalJid(rawJid: string, altJid?: string): string {
  if (!rawJid) return '';
  const normalized = normalizeJidSafe(rawJid);

  if (altJid) {
    const normAlt = normalizeJidSafe(altJid);
    if (isLidJid(normalized) && normAlt.endsWith('@s.whatsapp.net')) {
      registerLidPnMapping(normalized, normAlt);
      return normAlt;
    }
    if (normalized.endsWith('@s.whatsapp.net') && isLidJid(normAlt)) {
      registerLidPnMapping(normAlt, normalized);
      return normalized;
    }
  }

  if (isLidJid(normalized)) {
    const mapped = lidToPnMap.get(normalized);
    if (mapped) return mapped;
  }

  return normalized;
}

function mergeLidChatIntoPn(lidJid: string, pnJid: string): boolean {
  if (!lidJid || !pnJid || lidJid === pnJid) return false;
  let changed = false;
  const oldChat = chatsMap.get(lidJid);
  const existingPnChat = chatsMap.get(pnJid);
  if (oldChat) {
    changed = true;
    const oldPreferred = !isRawNumericOrPhoneLabel(oldChat.name) ? oldChat.name : undefined;
    if (!existingPnChat) {
      chatsMap.set(pnJid, {
        ...oldChat,
        jid: pnJid,
        phone: formatPhoneFromJid(pnJid),
        name: getBestChatName(pnJid, oldPreferred),
      });
    } else {
      const newer =
        oldChat.lastMessageTimestamp > existingPnChat.lastMessageTimestamp
          ? oldChat
          : existingPnChat;
      const existingPreferred = !isRawNumericOrPhoneLabel(existingPnChat.name)
        ? existingPnChat.name
        : oldPreferred;
      chatsMap.set(pnJid, {
        ...existingPnChat,
        phone: formatPhoneFromJid(pnJid),
        name: getBestChatName(pnJid, existingPreferred),
        unreadCount: existingPnChat.unreadCount + oldChat.unreadCount,
        lastMessageText: newer.lastMessageText,
        lastMessageTimestamp: newer.lastMessageTimestamp,
        lastMessageFromMe: newer.lastMessageFromMe,
        profilePicUrl: existingPnChat.profilePicUrl || oldChat.profilePicUrl,
      });
    }
    chatsMap.delete(lidJid);
  }

  const oldMsgs = messagesMap.get(lidJid);
  if (oldMsgs && oldMsgs.length > 0) {
    changed = true;
    const currentPnMsgs = messagesMap.get(pnJid) || [];
    const merged = new Map<string, WaChatMessage>();
    for (const m of currentPnMsgs) merged.set(m.id, m);
    for (const m of oldMsgs) {
      merged.set(m.id, { ...m, jid: pnJid });
      const oldRawKey = getRawMediaKey(lidJid, m.id);
      const rawMsg = rawMediaMessagesMap.get(oldRawKey);
      if (rawMsg) {
        rawMediaMessagesMap.set(getRawMediaKey(pnJid, m.id), rawMsg);
        rawMediaMessagesMap.delete(oldRawKey);
      }
    }
    const sorted = Array.from(merged.values())
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-MAX_MESSAGES_PER_CHAT);
    messagesMap.set(pnJid, sorted);
    messagesMap.delete(lidJid);
  }

  return changed;
}

function getBestChatName(jid: string, fallbackName?: string | null): string {
  const contact = contactsMap.get(jid);
  const existingChatName = chatsMap.get(jid)?.name;
  const cleanFallback =
    fallbackName && !isRawNumericOrPhoneLabel(fallbackName) ? fallbackName : undefined;
  const cleanExisting =
    existingChatName && !isRawNumericOrPhoneLabel(existingChatName)
      ? existingChatName
      : undefined;
  const candidate =
    contact?.name ||
    contact?.verifiedName ||
    contact?.notify ||
    cleanFallback ||
    cleanExisting;
  if (candidate && candidate.trim() && candidate.trim() !== jid) {
    return candidate.trim();
  }
  if (jid.endsWith('@g.us')) {
    return 'Grupo WhatsApp';
  }
  if (isLidJid(jid)) {
    return 'Contato WhatsApp';
  }
  return formatPhoneFromJid(jid) || 'Contato WhatsApp';
}

function unwrapMessageContent(
  msg?: proto.IMessage | null
): proto.IMessage | null {
  if (!msg) return null;
  if (msg.deviceSentMessage?.message) {
    return unwrapMessageContent(msg.deviceSentMessage.message);
  }
  if (msg.ephemeralMessage?.message) {
    return unwrapMessageContent(msg.ephemeralMessage.message);
  }
  if (msg.viewOnceMessage?.message) {
    return unwrapMessageContent(msg.viewOnceMessage.message);
  }
  if (msg.viewOnceMessageV2?.message) {
    return unwrapMessageContent(msg.viewOnceMessageV2.message);
  }
  if (msg.viewOnceMessageV2Extension?.message) {
    return unwrapMessageContent(msg.viewOnceMessageV2Extension.message);
  }
  if (msg.documentWithCaptionMessage?.message) {
    return unwrapMessageContent(msg.documentWithCaptionMessage.message);
  }
  if (msg.editedMessage?.message) {
    return unwrapMessageContent(msg.editedMessage.message);
  }
  if (msg.associatedChildMessage?.message) {
    return unwrapMessageContent(msg.associatedChildMessage.message);
  }
  if (msg.botInvokeMessage?.message) {
    return unwrapMessageContent(msg.botInvokeMessage.message);
  }
  return msg;
}

function extractMessageTextAndType(rawContent?: proto.IMessage | null): {
  text: string;
  messageType: WaChatMessage['messageType'];
  skip?: boolean;
  mediaMimeType?: string;
  mediaFileName?: string;
  mediaDurationSec?: number;
  isVoiceNote?: boolean;
  caption?: string;
  hasDownloadableMedia?: boolean;
  unwrapped?: proto.IMessage | null;
} {
  const content = unwrapMessageContent(rawContent);
  if (!content) return { text: '', messageType: 'other', skip: true };

  if (
    content.protocolMessage ||
    content.senderKeyDistributionMessage ||
    content.reactionMessage ||
    content.encReactionMessage
  ) {
    return { text: '', messageType: 'other', skip: true };
  }

  if (typeof content.conversation === 'string' && content.conversation.trim()) {
    return { text: content.conversation.trim(), messageType: 'text' };
  }
  if (content.extendedTextMessage?.text) {
    return { text: content.extendedTextMessage.text.trim(), messageType: 'text' };
  }
  if (content.imageMessage) {
    const cap = content.imageMessage.caption?.trim() || '';
    return {
      text: cap ? `[Imagem] ${cap}` : '[Imagem]',
      messageType: 'image',
      mediaMimeType: content.imageMessage.mimetype || 'image/jpeg',
      caption: cap || undefined,
      hasDownloadableMedia: true,
      unwrapped: content,
    };
  }
  const vidMsg = content.videoMessage || content.ptvMessage;
  if (vidMsg) {
    const cap = vidMsg.caption?.trim() || '';
    return {
      text: cap ? `[Vídeo] ${cap}` : '[Vídeo]',
      messageType: 'video',
      mediaMimeType: vidMsg.mimetype || 'video/mp4',
      mediaDurationSec: typeof vidMsg.seconds === 'number' ? vidMsg.seconds : undefined,
      caption: cap || undefined,
      hasDownloadableMedia: true,
      unwrapped: content,
    };
  }
  if (content.audioMessage) {
    const isVoice = Boolean(content.audioMessage.ptt);
    return {
      text: isVoice ? '[Mensagem de voz]' : '[Áudio]',
      messageType: 'audio',
      mediaMimeType: content.audioMessage.mimetype || 'audio/ogg',
      mediaDurationSec:
        typeof content.audioMessage.seconds === 'number'
          ? content.audioMessage.seconds
          : undefined,
      isVoiceNote: isVoice,
      hasDownloadableMedia: true,
      unwrapped: content,
    };
  }
  if (content.documentMessage) {
    const fname = content.documentMessage.fileName || 'Arquivo';
    return {
      text: `[Documento: ${fname}]`,
      messageType: 'document',
      mediaMimeType: content.documentMessage.mimetype || 'application/octet-stream',
      mediaFileName: fname,
      hasDownloadableMedia: true,
      unwrapped: content,
    };
  }
  if (content.stickerMessage) {
    return {
      text: '[Figurinha]',
      messageType: 'sticker',
      mediaMimeType: content.stickerMessage.mimetype || 'image/webp',
      hasDownloadableMedia: true,
      unwrapped: content,
    };
  }
  if (content.locationMessage || content.liveLocationMessage) {
    return { text: '[Localização compartilhada]', messageType: 'other' };
  }
  if (content.contactMessage) {
    return {
      text: `[Contato: ${content.contactMessage.displayName || 'Sem nome'}]`,
      messageType: 'other',
    };
  }
  if (content.contactsArrayMessage) {
    const count = content.contactsArrayMessage.contacts?.length || 1;
    return { text: `[Contatos compartilhados (${count})]`, messageType: 'other' };
  }
  if (content.buttonsResponseMessage?.selectedDisplayText) {
    return {
      text: content.buttonsResponseMessage.selectedDisplayText,
      messageType: 'text',
    };
  }
  if (content.listResponseMessage?.title) {
    return {
      text: content.listResponseMessage.title,
      messageType: 'text',
    };
  }
  if (content.templateButtonReplyMessage?.selectedDisplayText) {
    return {
      text: content.templateButtonReplyMessage.selectedDisplayText,
      messageType: 'text',
    };
  }
  if (content.buttonsMessage?.contentText) {
    return { text: content.buttonsMessage.contentText.trim(), messageType: 'text' };
  }
  if (content.listMessage?.description || content.listMessage?.title) {
    return {
      text: (content.listMessage.title || content.listMessage.description || '').trim(),
      messageType: 'text',
    };
  }
  if (
    content.pollCreationMessage?.name ||
    content.pollCreationMessageV2?.name ||
    content.pollCreationMessageV3?.name
  ) {
    const name =
      content.pollCreationMessage?.name ||
      content.pollCreationMessageV2?.name ||
      content.pollCreationMessageV3?.name ||
      'Enquete';
    return { text: `[Enquete] ${name}`, messageType: 'text' };
  }
  if (content.interactiveMessage?.body?.text) {
    return { text: content.interactiveMessage.body.text.trim(), messageType: 'text' };
  }
  return { text: '[Mensagem não suportada]', messageType: 'other' };
}

function toTimestampMs(ts: unknown): number {
  if (typeof ts === 'number') {
    return ts > 1e12 ? ts : ts * 1000;
  }
  if (ts && typeof ts === 'object' && 'toNumber' in ts) {
    const num = (ts as { toNumber: () => number }).toNumber();
    return num > 1e12 ? num : num * 1000;
  }
  if (ts && typeof ts === 'object' && 'low' in ts) {
    const num = Number((ts as { low: number }).low);
    return num > 1e12 ? num : num * 1000;
  }
  return Date.now();
}

function mapMessageStatus(
  status?: number | null
): WaChatMessage['status'] | undefined {
  if (status === proto.WebMessageInfo.Status.PENDING) return 'pending';
  if (status === proto.WebMessageInfo.Status.SERVER_ACK) return 'sent';
  if (status === proto.WebMessageInfo.Status.DELIVERY_ACK) return 'delivered';
  if (
    status === proto.WebMessageInfo.Status.READ ||
    status === proto.WebMessageInfo.Status.PLAYED
  ) {
    return 'read';
  }
  return undefined;
}

function emitSse(event: string, data: unknown): void {
  if (sseClients.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastStatus(): void {
  emitSse('status', getWhatsAppStatus());
}

function upsertContactRecord(contact: Partial<Contact>): void {
  if (!contact.id) return;
  if (contact.lid && contact.phoneNumber) {
    registerLidPnMapping(contact.lid, contact.phoneNumber);
  } else if (isLidJid(contact.id) && contact.phoneNumber) {
    registerLidPnMapping(contact.id, contact.phoneNumber);
  } else if (contact.id.endsWith('@s.whatsapp.net') && contact.lid) {
    registerLidPnMapping(contact.lid, contact.id);
  }

  const canonical = resolveCanonicalJid(contact.id, contact.phoneNumber || contact.lid);
  if (!canonical || isIgnoredJid(canonical)) return;
  const prev = contactsMap.get(canonical) || {};
  const next = {
    name: contact.name || prev.name,
    notify: contact.notify || prev.notify,
    verifiedName: contact.verifiedName || prev.verifiedName,
  };
  contactsMap.set(canonical, next);

  const existingChat = chatsMap.get(canonical);
  if (existingChat) {
    const updatedName = getBestChatName(canonical, existingChat.name);
    const updatedPhone = canonical.endsWith('@g.us') ? '' : formatPhoneFromJid(canonical);
    if (updatedName !== existingChat.name || updatedPhone !== existingChat.phone) {
      chatsMap.set(canonical, { ...existingChat, name: updatedName, phone: updatedPhone });
    }
  }
}

function upsertChatRecord(chat: Partial<Chat>): void {
  if (!chat.id) return;
  const chatWithLid = chat as Partial<Chat> & { pnJid?: string; lidJid?: string };
  if (chatWithLid.lidJid && chatWithLid.pnJid) {
    registerLidPnMapping(chatWithLid.lidJid, chatWithLid.pnJid);
  }
  const canonical = resolveCanonicalJid(
    chat.id,
    chatWithLid.pnJid || chatWithLid.lidJid
  );
  if (!canonical || isIgnoredJid(canonical)) return;

  const prev = chatsMap.get(canonical);
  const ts =
    typeof chat.conversationTimestamp === 'number' ||
    typeof chat.conversationTimestamp === 'object'
      ? toTimestampMs(chat.conversationTimestamp)
      : prev?.lastMessageTimestamp || Date.now();

  const summary: WaChatSummary = {
    jid: canonical,
    phone: canonical.endsWith('@g.us') ? '' : formatPhoneFromJid(canonical),
    name: getBestChatName(canonical, chat.name || prev?.name),
    isGroup: canonical.endsWith('@g.us'),
    unreadCount:
      typeof chat.unreadCount === 'number'
        ? Math.max(0, chat.unreadCount)
        : prev?.unreadCount || 0,
    lastMessageText: prev?.lastMessageText || '',
    lastMessageTimestamp: Math.max(ts, prev?.lastMessageTimestamp || 0),
    lastMessageFromMe: prev?.lastMessageFromMe || false,
    profilePicUrl: prev?.profilePicUrl,
  };
  chatsMap.set(canonical, summary);
}

function ingestWaMessage(msg: WAMessage, isRealtimeNotify: boolean): WaChatMessage | null {
  const rawJid = msg.key?.remoteJid;
  if (!rawJid || isIgnoredJid(rawJid)) return null;

  const canonical = resolveCanonicalJid(rawJid, msg.key?.remoteJidAlt);
  if (!canonical || isIgnoredJid(canonical)) return null;

  const msgId = msg.key?.id;
  if (!msgId) return null;

  const extracted = extractMessageTextAndType(msg.message);
  if (extracted.skip || !extracted.text) return null;

  const fromMe = Boolean(msg.key?.fromMe);
  const timestamp = toTimestampMs(msg.messageTimestamp);
  const pushName = !fromMe && msg.pushName ? msg.pushName.trim() : '';

  if (pushName && !canonical.endsWith('@g.us')) {
    const prevContact = contactsMap.get(canonical) || {};
    if (!prevContact.notify) {
      contactsMap.set(canonical, { ...prevContact, notify: pushName });
    }
  }

  if (extracted.hasDownloadableMedia && extracted.unwrapped) {
    const rawKey = getRawMediaKey(canonical, msgId);
    rawMediaMessagesMap.set(rawKey, {
      ...msg,
      message: extracted.unwrapped,
    });
    if (rawMediaMessagesMap.size > MAX_RAW_MEDIA_CACHE) {
      const oldestKey = rawMediaMessagesMap.keys().next().value;
      if (oldestKey) rawMediaMessagesMap.delete(oldestKey);
    }
  }

  const list = messagesMap.get(canonical) || [];
  const idx = list.findIndex((m) => m.id === msgId);
  const existingMsg = idx >= 0 ? list[idx] : undefined;

  const chatMsg: WaChatMessage = {
    id: msgId,
    jid: canonical,
    fromMe,
    senderName: fromMe
      ? connectedUser?.name || 'Você'
      : pushName || getBestChatName(canonical),
    text: extracted.text,
    messageType: extracted.messageType,
    timestamp,
    status: mapMessageStatus(msg.status),
    mediaUrl: existingMsg?.mediaUrl,
    mediaMimeType: extracted.mediaMimeType || existingMsg?.mediaMimeType,
    mediaFileName: extracted.mediaFileName || existingMsg?.mediaFileName,
    mediaDurationSec: extracted.mediaDurationSec ?? existingMsg?.mediaDurationSec,
    isVoiceNote: extracted.isVoiceNote ?? existingMsg?.isVoiceNote,
    caption: extracted.caption ?? existingMsg?.caption,
  };

  if (idx >= 0) {
    list[idx] = { ...existingMsg, ...chatMsg };
  } else {
    list.push(chatMsg);
  }
  list.sort((a, b) => a.timestamp - b.timestamp);
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
  }
  messagesMap.set(canonical, list);

  const prevChat = chatsMap.get(canonical);
  const latestInList = list[list.length - 1];
  const isLatest = !prevChat || timestamp >= prevChat.lastMessageTimestamp;

  chatsMap.set(canonical, {
    jid: canonical,
    phone: canonical.endsWith('@g.us') ? '' : formatPhoneFromJid(canonical),
    name: getBestChatName(canonical, prevChat?.name),
    isGroup: canonical.endsWith('@g.us'),
    unreadCount:
      isRealtimeNotify && !fromMe
        ? (prevChat?.unreadCount || 0) + 1
        : prevChat?.unreadCount || 0,
    lastMessageText: isLatest
      ? extracted.text
      : prevChat?.lastMessageText || latestInList?.text || extracted.text,
    lastMessageTimestamp: isLatest
      ? timestamp
      : prevChat?.lastMessageTimestamp || timestamp,
    lastMessageFromMe: isLatest
      ? fromMe
      : prevChat?.lastMessageFromMe ?? fromMe,
    profilePicUrl: prevChat?.profilePicUrl,
  });

  return chatMsg;
}

export function getWhatsAppStatus(): WaSessionStatusPayload {
  return {
    status: connectionStatus,
    qr: currentQr,
    qrDataUrl: currentQrDataUrl,
    qrGeneratedAt: currentQrGeneratedAt,
    connectedUser,
    lastError,
    chatsCount: chatsMap.size,
  };
}

export function getWhatsAppChats(): WaChatSummary[] {
  for (const jid of Array.from(chatsMap.keys())) {
    if (isLidJid(jid)) {
      const mapped = lidToPnMap.get(jid);
      if (mapped) {
        mergeLidChatIntoPn(jid, mapped);
      }
    }
  }
  return Array.from(chatsMap.values()).sort(
    (a, b) => b.lastMessageTimestamp - a.lastMessageTimestamp
  );
}

export function getWhatsAppMessages(jid: string): WaChatMessage[] {
  const canonical = resolveCanonicalJid(jid);
  return [...(messagesMap.get(canonical) || [])].sort(
    (a, b) => a.timestamp - b.timestamp
  );
}

async function downloadAndSaveMediaForMessage(
  canonicalJid: string,
  msgId: string
): Promise<WaChatMessage | null> {
  const rawKey = getRawMediaKey(canonicalJid, msgId);
  const list = messagesMap.get(canonicalJid);
  const existing = list?.find((m) => m.id === msgId);
  if (existing?.mediaUrl) {
    const filePart = existing.mediaUrl.split('/').pop() || '';
    if (filePart && getWaMediaFilePath(decodeURIComponent(filePart))) {
      return existing;
    }
  }

  const rawMsg = rawMediaMessagesMap.get(rawKey);
  if (!rawMsg || !sock || connectionStatus !== 'connected') {
    return existing || null;
  }

  const inflight = mediaDownloadInFlight.get(rawKey);
  if (inflight) return inflight;

  const task = (async (): Promise<WaChatMessage | null> => {
    try {
      const downloadPromise = downloadMediaMessage(
        rawMsg,
        'buffer',
        {},
        {
          logger: pino({ level: 'silent' }) as unknown as NonNullable<
            Parameters<typeof makeWASocket>[0]['logger']
          >,
          reuploadRequest: sock!.updateMediaMessage,
        }
      );
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Media download timeout')), 10000)
      );
      const buffer = await Promise.race([downloadPromise, timeoutPromise]);
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return existing || null;
      }

      const currentList = messagesMap.get(canonicalJid);
      const targetIdx = currentList ? currentList.findIndex((m) => m.id === msgId) : -1;
      const targetMsg = targetIdx >= 0 && currentList ? currentList[targetIdx] : existing;
      if (!targetMsg) return null;

      const mediaUrl = saveMediaBufferToDisk(
        buffer,
        targetMsg.mediaMimeType,
        targetMsg.mediaFileName
      );
      const updated: WaChatMessage = {
        ...targetMsg,
        mediaUrl,
      };
      if (currentList && targetIdx >= 0) {
        currentList[targetIdx] = updated;
        scheduleSaveStore();
      }
      return updated;
    } catch {
      return existing || null;
    } finally {
      mediaDownloadInFlight.delete(rawKey);
    }
  })();

  mediaDownloadInFlight.set(rawKey, task);
  return task;
}

export async function ensureChatMediaDownloaded(jid: string): Promise<WaChatMessage[]> {
  const canonical = resolveCanonicalJid(jid);
  const current = getWhatsAppMessages(canonical);
  if (!sock || connectionStatus !== 'connected') {
    return current;
  }
  const candidates = current
    .filter((m) => {
      if (
        m.messageType !== 'image' &&
        m.messageType !== 'audio' &&
        m.messageType !== 'sticker' &&
        m.messageType !== 'video' &&
        m.messageType !== 'document'
      ) {
        return false;
      }
      if (m.mediaUrl) {
        const filePart = m.mediaUrl.split('/').pop() || '';
        if (filePart && getWaMediaFilePath(decodeURIComponent(filePart))) {
          return false;
        }
      }
      return rawMediaMessagesMap.has(getRawMediaKey(canonical, m.id));
    })
    .slice(-12);

  if (candidates.length > 0) {
    const batchSize = 3;
    for (let i = 0; i < candidates.length; i += batchSize) {
      const slice = candidates.slice(i, i + batchSize);
      await Promise.allSettled(
        slice.map((m) => downloadAndSaveMediaForMessage(canonical, m.id))
      );
    }
  }

  return getWhatsAppMessages(canonical);
}

export async function fetchWhatsAppMessageMedia(
  jid: string,
  msgId: string
): Promise<WaChatMessage | null> {
  const canonical = resolveCanonicalJid(jid);
  const updated = await downloadAndSaveMediaForMessage(canonical, msgId);
  if (updated?.mediaUrl) {
    emitSse('message', updated);
  }
  return updated;
}

export function markWhatsAppChatRead(jid: string): void {
  const canonical = resolveCanonicalJid(jid);
  const existing = chatsMap.get(canonical);
  if (existing && existing.unreadCount > 0) {
    chatsMap.set(canonical, { ...existing, unreadCount: 0 });
    scheduleSaveStore();
    emitSse('chats', getWhatsAppChats());
  }
}

export function registerWhatsAppSseClient(res: Response): () => void {
  sseClients.add(res);
  res.write(`event: status\ndata: ${JSON.stringify(getWhatsAppStatus())}\n\n`);
  res.write(`event: chats\ndata: ${JSON.stringify(getWhatsAppChats())}\n\n`);
  return () => {
    sseClients.delete(res);
  };
}

function hasSavedAuthCreds(): boolean {
  try {
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
  } catch {
    return false;
  }
}

function clearAuthDirectory(): void {
  try {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('Erro ao limpar diretório auth do WhatsApp:', err);
  }
}

function clearAllWaStoreData(): void {
  if (saveStoreTimer) {
    clearTimeout(saveStoreTimer);
    saveStoreTimer = null;
  }
  chatsMap.clear();
  messagesMap.clear();
  contactsMap.clear();
  lidToPnMap.clear();
  avatarCache.clear();
  rawMediaMessagesMap.clear();
  mediaDownloadInFlight.clear();
  try {
    if (fs.existsSync(STORE_FILE)) {
      fs.unlinkSync(STORE_FILE);
    }
    if (fs.existsSync(MEDIA_DIR)) {
      fs.rmSync(MEDIA_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('Erro ao limpar histórico local do WhatsApp:', err);
  }
}

async function resolvePendingLidChatsViaSocket(
  activeSock: WASocket,
  generation: number
): Promise<void> {
  if (generation !== socketGeneration || !activeSock?.signalRepository?.lidMapping) {
    return;
  }
  const unresolvedLids = Array.from(chatsMap.keys()).filter((jid) => isLidJid(jid));
  if (unresolvedLids.length === 0) return;

  try {
    const lidStore = activeSock.signalRepository.lidMapping;
    let changed = false;
    if (typeof lidStore.getPNsForLIDs === 'function') {
      const mappings = await lidStore.getPNsForLIDs(unresolvedLids);
      if (generation !== socketGeneration) return;
      if (Array.isArray(mappings)) {
        for (const item of mappings) {
          if (item?.lid && item?.pn && registerLidPnMapping(item.lid, item.pn)) {
            changed = true;
          }
        }
      }
    } else if (typeof lidStore.getPNForLID === 'function') {
      for (const lid of unresolvedLids) {
        if (generation !== socketGeneration) return;
        const pn = await lidStore.getPNForLID(lid);
        if (pn && registerLidPnMapping(lid, pn)) {
          changed = true;
        }
      }
    }
    if (changed && generation === socketGeneration) {
      scheduleSaveStore();
      broadcastStatus();
      emitSse('chats', getWhatsAppChats());
    }
  } catch {
    // Ignore signalRepository LID lookup failures
  }
}

function cleanupCurrentSocket(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sock) {
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.ev.removeAllListeners('messaging-history.set');
      sock.ev.removeAllListeners('chats.upsert');
      sock.ev.removeAllListeners('chats.update');
      sock.ev.removeAllListeners('contacts.upsert');
      sock.ev.removeAllListeners('contacts.update');
      sock.ev.removeAllListeners('lid-mapping.update');
      sock.ev.removeAllListeners('messages.upsert');
      sock.ev.removeAllListeners('messages.update');
      sock.ws?.close?.();
    } catch {
      // Ignore cleanup errors
    }
    sock = null;
  }
}

export async function connectWhatsAppSession(options?: {
  forceNewQr?: boolean;
}): Promise<WaSessionStatusPayload> {
  if (connectionStatus === 'connected' && sock && !options?.forceNewQr) {
    return getWhatsAppStatus();
  }
  if (connectInFlight && !options?.forceNewQr) {
    return connectInFlight;
  }

  if (options?.forceNewQr) {
    isExplicitDisconnect = true;
    cleanupCurrentSocket();
    clearAuthDirectory();
    currentQr = null;
    currentQrDataUrl = null;
    currentQrGeneratedAt = null;
    connectedUser = null;
  }

  isExplicitDisconnect = false;
  lastError = null;
  connectionStatus = 'connecting';
  broadcastStatus();

  const runConnect = async (): Promise<WaSessionStatusPayload> => {
    const generation = ++socketGeneration;
    try {
      ensureSessionDirs();
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

      let version: [number, number, number] | undefined;
      try {
        const fetched = await fetchLatestBaileysVersion();
        version = fetched.version;
      } catch {
        version = undefined;
      }

      const newSock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: 'silent' }) as unknown as Parameters<
          typeof makeWASocket
        >[0]['logger'],
        browser: Browsers.macOS('Rafinha Lanches'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
      });

      sock = newSock;

      newSock.ev.on('creds.update', async () => {
        if (generation !== socketGeneration) return;
        await saveCreds();
      });

      newSock.ev.on('connection.update', async (update) => {
        if (generation !== socketGeneration) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          currentQr = qr;
          currentQrGeneratedAt = Date.now();
          connectionStatus = 'qr';
          lastError = null;
          try {
            currentQrDataUrl = await QRCode.toDataURL(qr, {
              width: 320,
              margin: 2,
              color: {
                dark: '#0F172A',
                light: '#FFFFFF',
              },
            });
          } catch {
            currentQrDataUrl = null;
          }
          broadcastStatus();
        }

        if (connection === 'open') {
          currentQr = null;
          currentQrDataUrl = null;
          currentQrGeneratedAt = null;
          lastError = null;
          connectionStatus = 'connected';
          const meUser = newSock.user as
            | { id?: string; lid?: string; name?: string }
            | undefined;
          const userId = meUser?.id || '';
          if (meUser?.lid && userId) {
            registerLidPnMapping(meUser.lid, userId);
          }
          const normalizedUserId = userId ? resolveCanonicalJid(userId) : '';
          connectedUser = {
            id: normalizedUserId || userId,
            phone: normalizedUserId ? formatPhoneFromJid(normalizedUserId) : '',
            name: meUser?.name || 'WhatsApp Conectado',
          };
          if (normalizedUserId) {
            void getWhatsAppAvatar(normalizedUserId).then((picUrl) => {
              if (picUrl && connectedUser && generation === socketGeneration) {
                connectedUser = { ...connectedUser, profilePicUrl: picUrl };
                broadcastStatus();
              }
            });
          }
          broadcastStatus();
          emitSse('chats', getWhatsAppChats());
          void resolvePendingLidChatsViaSocket(newSock, generation);
        }

        if (connection === 'close') {
          const statusCode = (
            lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
          )?.output?.statusCode;

          const wasLoggedOut =
            statusCode === DisconnectReason.loggedOut || statusCode === 401;
          const qrTimedOut =
            statusCode === DisconnectReason.timedOut || statusCode === 408;

          if (isExplicitDisconnect) {
            connectionStatus = 'disconnected';
            connectedUser = null;
            currentQr = null;
            currentQrDataUrl = null;
            broadcastStatus();
            return;
          }

          if (wasLoggedOut) {
            clearAuthDirectory();
            clearAllWaStoreData();
            sock = null;
            connectedUser = null;
            currentQr = null;
            currentQrDataUrl = null;
            currentQrGeneratedAt = null;
            connectionStatus = 'disconnected';
            lastError =
              'Sessão desconectada pelo celular. Gere um novo QR Code para reconectar.';
            broadcastStatus();
            emitSse('chats', []);
            return;
          }

          // If QR was never scanned and timed out, stop and let user click Generate QR again
          if (!state.creds.registered && (qrTimedOut || currentQr)) {
            sock = null;
            currentQr = null;
            currentQrDataUrl = null;
            connectionStatus = 'disconnected';
            lastError =
              'Tempo de leitura do QR Code expirou. Clique em Gerar QR Code para tentar novamente.';
            broadcastStatus();
            return;
          }

          // Registered session or restart required (515 after pairing): auto-reconnect
          connectionStatus = 'connecting';
          broadcastStatus();
          reconnectTimer = setTimeout(() => {
            if (generation === socketGeneration && !isExplicitDisconnect) {
              void connectWhatsAppSession();
            }
          }, statusCode === DisconnectReason.restartRequired ? 500 : 2500);
        }
      });

      newSock.ev.on('lid-mapping.update', (mapping) => {
        if (generation !== socketGeneration) return;
        if (mapping.lid && mapping.pn) {
          const changed = registerLidPnMapping(mapping.lid, mapping.pn);
          if (changed) {
            scheduleSaveStore();
            emitSse('chats', getWhatsAppChats());
          }
        }
      });

      newSock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) => {
        if (generation !== socketGeneration) return;
        if (Array.isArray(lidPnMappings)) {
          for (const m of lidPnMappings) {
            if (m.lid && m.pn) {
              registerLidPnMapping(m.lid, m.pn);
            }
          }
        }
        if (Array.isArray(contacts)) {
          for (const c of contacts) upsertContactRecord(c);
        }
        if (Array.isArray(chats)) {
          for (const ch of chats) upsertChatRecord(ch);
        }
        if (Array.isArray(messages)) {
          for (const m of messages) ingestWaMessage(m, false);
        }
        scheduleSaveStore();
        broadcastStatus();
        emitSse('chats', getWhatsAppChats());
        void resolvePendingLidChatsViaSocket(newSock, generation);
      });

      newSock.ev.on('contacts.upsert', (contacts) => {
        if (generation !== socketGeneration) return;
        for (const c of contacts) upsertContactRecord(c);
        scheduleSaveStore();
        emitSse('chats', getWhatsAppChats());
      });

      newSock.ev.on('contacts.update', (contacts) => {
        if (generation !== socketGeneration) return;
        for (const c of contacts) upsertContactRecord(c);
        scheduleSaveStore();
        emitSse('chats', getWhatsAppChats());
      });

      newSock.ev.on('chats.upsert', (chats) => {
        if (generation !== socketGeneration) return;
        for (const ch of chats) upsertChatRecord(ch);
        scheduleSaveStore();
        emitSse('chats', getWhatsAppChats());
        void resolvePendingLidChatsViaSocket(newSock, generation);
      });

      newSock.ev.on('chats.update', (updates) => {
        if (generation !== socketGeneration) return;
        for (const u of updates) {
          if (u.id) upsertChatRecord(u as Partial<Chat>);
        }
        scheduleSaveStore();
        emitSse('chats', getWhatsAppChats());
      });

      newSock.ev.on('messages.upsert', ({ messages, type }) => {
        if (generation !== socketGeneration) return;
        const isNotify = type === 'notify';
        const ingested: WaChatMessage[] = [];
        let hasLid = false;
        for (const m of messages) {
          const parsed = ingestWaMessage(m, isNotify);
          if (parsed) {
            ingested.push(parsed);
            if (isLidJid(parsed.jid)) hasLid = true;
          }
        }
        if (ingested.length > 0) {
          scheduleSaveStore();
          for (const item of ingested) {
            emitSse('message', item);
            if (
              isNotify &&
              (item.messageType === 'image' ||
                item.messageType === 'audio' ||
                item.messageType === 'sticker' ||
                item.messageType === 'video')
            ) {
              void downloadAndSaveMediaForMessage(item.jid, item.id).then((updated) => {
                if (updated?.mediaUrl && generation === socketGeneration) {
                  emitSse('message', updated);
                }
              });
            }
          }
          emitSse('chats', getWhatsAppChats());
          if (hasLid) {
            void resolvePendingLidChatsViaSocket(newSock, generation);
          }
        }
      });

      newSock.ev.on('messages.update', (updates) => {
        if (generation !== socketGeneration) return;
        let changed = false;
        for (const u of updates) {
          const rawJid = u.key?.remoteJid;
          const msgId = u.key?.id;
          if (!rawJid || !msgId || !u.update?.status) continue;
          const canonical = resolveCanonicalJid(rawJid, u.key?.remoteJidAlt);
          const list = messagesMap.get(canonical);
          if (!list) continue;
          const target = list.find((m) => m.id === msgId);
          if (target) {
            target.status = mapMessageStatus(u.update.status);
            changed = true;
          }
        }
        if (changed) {
          scheduleSaveStore();
        }
      });

      return getWhatsAppStatus();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro inesperado ao iniciar sessão do WhatsApp.';
      connectionStatus = 'error';
      lastError = msg;
      broadcastStatus();
      return getWhatsAppStatus();
    } finally {
      connectInFlight = null;
    }
  };

  connectInFlight = runConnect();
  return connectInFlight;
}

export async function disconnectWhatsAppSession(options?: {
  clearStore?: boolean;
}): Promise<WaSessionStatusPayload> {
  isExplicitDisconnect = true;
  socketGeneration++;
  const activeSock = sock;
  cleanupCurrentSocket();
  if (activeSock) {
    try {
      await activeSock.logout();
    } catch {
      // Ignore logout failure if socket was already closed
    }
  }
  clearAuthDirectory();
  if (options?.clearStore !== false) {
    clearAllWaStoreData();
  }
  connectionStatus = 'disconnected';
  currentQr = null;
  currentQrDataUrl = null;
  currentQrGeneratedAt = null;
  connectedUser = null;
  lastError = null;
  broadcastStatus();
  emitSse('chats', getWhatsAppChats());
  return getWhatsAppStatus();
}

export function normalizePhoneToBrazilianWaDigits(rawPhone: string): string | null {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  if (digits.length < 11 || digits.length > 15) return null;
  return digits;
}

function buildBrazilianPhoneCandidates(digits: string): string[] {
  const candidates = [digits];
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    candidates.push(`${digits.slice(0, 4)}${digits.slice(5)}`);
  } else if (digits.startsWith('55') && digits.length === 12) {
    candidates.push(`${digits.slice(0, 4)}9${digits.slice(4)}`);
  }
  return Array.from(new Set(candidates));
}

function findExistingChatByPhoneDigits(digits: string): string | null {
  const tail8 = digits.slice(-8);
  if (tail8.length < 8) return null;
  for (const chat of chatsMap.values()) {
    if (chat.isGroup) continue;
    const jidDigits = (chat.jid.split('@')[0] || '').split(':')[0].replace(/\D/g, '');
    if (jidDigits && jidDigits.slice(-8) === tail8) {
      return chat.jid;
    }
    const phoneDigits = String(chat.phone || '').replace(/\D/g, '');
    if (phoneDigits && phoneDigits.slice(-8) === tail8) {
      return chat.jid;
    }
  }
  return null;
}

async function resolveTargetWhatsAppJid(jid?: string, to?: string): Promise<string> {
  if (!sock || connectionStatus !== 'connected') {
    throw new Error(
      'WhatsApp não conectado. Leia o QR Code na aba Gerência primeiro.'
    );
  }
  let targetJid = (jid || '').trim();
  if (!targetJid && to) {
    const digits = normalizePhoneToBrazilianWaDigits(to);
    if (!digits) {
      throw new Error('Telefone de destino inválido. Informe DDD + número.');
    }
    const candidates = buildBrazilianPhoneCandidates(digits);
    targetJid = `${digits}@s.whatsapp.net`;
    let resolvedViaWa = false;
    try {
      const results = await sock.onWhatsApp(...candidates);
      const found = Array.isArray(results)
        ? results.find((r) => r?.exists && r?.jid)
        : undefined;
      if (found?.jid) {
        targetJid = found.jid;
        resolvedViaWa = true;
      }
    } catch {
      // Fall back to existing chat / standard JID if lookup fails
    }
    if (!resolvedViaWa) {
      const existingChatJid = findExistingChatByPhoneDigits(digits);
      if (existingChatJid) {
        targetJid = existingChatJid;
      }
    }
  }
  if (!targetJid) {
    throw new Error('Destinatário do WhatsApp não informado.');
  }
  return resolveCanonicalJid(targetJid);
}

async function transcodeAudioToOggOpus(
  inputBuffer: Buffer,
  inputMime: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const cleanMime = inputMime.split(';')[0].trim().toLowerCase();
  if (cleanMime === 'audio/ogg' && inputMime.toLowerCase().includes('opus')) {
    return { buffer: inputBuffer, mimeType: 'audio/ogg; codecs=opus' };
  }
  ensureSessionDirs();
  const stamp = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const inExt = getExtensionFromMime(cleanMime, '.webm');
  const inPath = path.join(MEDIA_DIR, `tmp_in_${stamp}${inExt}`);
  const outPath = path.join(MEDIA_DIR, `tmp_out_${stamp}.ogg`);
  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      inPath,
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-ar',
      '48000',
      '-ac',
      '1',
      outPath,
    ]);
    const converted = fs.readFileSync(outPath);
    if (converted.length > 0) {
      return { buffer: converted, mimeType: 'audio/ogg; codecs=opus' };
    }
  } catch {
    // Fallback to original buffer if ffmpeg cannot convert
  } finally {
    try {
      if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
    } catch {
      // Ignore cleanup
    }
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // Ignore cleanup
    }
  }
  return { buffer: inputBuffer, mimeType: cleanMime || 'audio/ogg; codecs=opus' };
}

export async function sendWhatsAppMessage(params: {
  jid?: string;
  to?: string;
  text: string;
  contactName?: string;
}): Promise<WaChatMessage> {
  if (!sock || connectionStatus !== 'connected') {
    throw new Error(
      'WhatsApp não conectado. Leia o QR Code na aba Gerência primeiro.'
    );
  }
  const cleanText = String(params.text || '').trim().slice(0, 2000);
  if (!cleanText) {
    throw new Error('Digite uma mensagem antes de enviar.');
  }

  const canonical = await resolveTargetWhatsAppJid(params.jid, params.to);
  const sentMsg = await sock.sendMessage(canonical, { text: cleanText });
  const msgId = sentMsg?.key?.id || `local_${Date.now()}`;
  const nowMs = Date.now();

  const cleanContactName = String(params.contactName || '').trim().slice(0, 120);
  const existingContact = contactsMap.get(canonical);
  if (cleanContactName && !existingContact?.name) {
    contactsMap.set(canonical, { ...existingContact, name: cleanContactName });
  }

  const chatMsg: WaChatMessage = {
    id: msgId,
    jid: canonical,
    fromMe: true,
    senderName: connectedUser?.name || 'Você',
    text: cleanText,
    messageType: 'text',
    timestamp: nowMs,
    status: 'sent',
  };

  const list = messagesMap.get(canonical) || [];
  if (!list.some((m) => m.id === msgId)) {
    list.push(chatMsg);
    list.sort((a, b) => a.timestamp - b.timestamp);
    if (list.length > MAX_MESSAGES_PER_CHAT) {
      list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
    }
    messagesMap.set(canonical, list);
  }

  const prevChat = chatsMap.get(canonical);
  const preferredName =
    prevChat?.name && !/^\+?[\d\s()-]+$/.test(prevChat.name.trim())
      ? prevChat.name
      : cleanContactName || prevChat?.name;

  chatsMap.set(canonical, {
    jid: canonical,
    phone: canonical.endsWith('@g.us') ? '' : formatPhoneFromJid(canonical),
    name: getBestChatName(canonical, preferredName),
    isGroup: canonical.endsWith('@g.us'),
    unreadCount: 0,
    lastMessageText: cleanText,
    lastMessageTimestamp: nowMs,
    lastMessageFromMe: true,
    profilePicUrl: prevChat?.profilePicUrl,
  });

  scheduleSaveStore();
  emitSse('message', chatMsg);
  emitSse('chats', getWhatsAppChats());

  return chatMsg;
}

export async function sendWhatsAppMediaMessage(params: {
  jid?: string;
  to?: string;
  mediaType: 'image' | 'audio';
  dataBase64: string;
  mimeType?: string;
  caption?: string;
  fileName?: string;
  isVoiceNote?: boolean;
  durationSec?: number;
  contactName?: string;
}): Promise<WaChatMessage> {
  if (!sock || connectionStatus !== 'connected') {
    throw new Error(
      'WhatsApp não conectado. Leia o QR Code na aba Gerência primeiro.'
    );
  }

  const rawData = String(params.dataBase64 || '').trim();
  if (!rawData) {
    throw new Error('Nenhum arquivo de mídia informado.');
  }

  let detectedMime = String(params.mimeType || '').trim();
  let base64Body = rawData;
  const dataUriMatch = rawData.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    if (!detectedMime) detectedMime = dataUriMatch[1].trim();
    base64Body = dataUriMatch[2].trim();
  }

  const rawBuffer = Buffer.from(base64Body, 'base64');
  if (rawBuffer.length === 0) {
    throw new Error('Arquivo de mídia inválido ou vazio.');
  }
  if (rawBuffer.length > MAX_MEDIA_UPLOAD_BYTES) {
    throw new Error('Arquivo muito grande. Envie arquivos de até 16 MB.');
  }

  const canonical = await resolveTargetWhatsAppJid(params.jid, params.to);
  const cleanCaption = String(params.caption || '').trim().slice(0, 1024);

  let sendBuffer: Buffer = rawBuffer;
  let sendMime =
    detectedMime ||
    (params.mediaType === 'image' ? 'image/jpeg' : 'audio/ogg; codecs=opus');

  let sentMsg: WAMessage | undefined;
  let msgText = '';
  const isVoice = params.mediaType === 'audio' && params.isVoiceNote !== false;

  if (params.mediaType === 'image') {
    const cleanImgMime = sendMime.split(';')[0].trim().toLowerCase() || 'image/jpeg';
    sendMime = cleanImgMime;
    msgText = cleanCaption ? `[Imagem] ${cleanCaption}` : '[Imagem]';
    sentMsg = await sock.sendMessage(canonical, {
      image: sendBuffer,
      mimetype: sendMime,
      caption: cleanCaption || undefined,
    });
  } else {
    const shouldTranscode =
      isVoice ||
      sendMime.toLowerCase().includes('webm') ||
      sendMime.toLowerCase().includes('wav');
    if (shouldTranscode) {
      const converted = await transcodeAudioToOggOpus(rawBuffer, sendMime);
      sendBuffer = converted.buffer;
      sendMime = converted.mimeType;
    }
    msgText = isVoice ? '[Mensagem de voz]' : '[Áudio]';
    sentMsg = await sock.sendMessage(canonical, {
      audio: sendBuffer,
      mimetype: sendMime,
      ptt: isVoice,
      seconds:
        typeof params.durationSec === 'number' && params.durationSec > 0
          ? Math.round(params.durationSec)
          : undefined,
    });
  }

  const msgId = sentMsg?.key?.id || `local_${Date.now()}`;
  const nowMs = Date.now();
  const mediaUrl = saveMediaBufferToDisk(sendBuffer, sendMime, params.fileName);

  const cleanContactName = String(params.contactName || '').trim().slice(0, 120);
  const existingContact = contactsMap.get(canonical);
  if (cleanContactName && !existingContact?.name) {
    contactsMap.set(canonical, { ...existingContact, name: cleanContactName });
  }

  const chatMsg: WaChatMessage = {
    id: msgId,
    jid: canonical,
    fromMe: true,
    senderName: connectedUser?.name || 'Você',
    text: msgText,
    messageType: params.mediaType,
    timestamp: nowMs,
    status: 'sent',
    mediaUrl,
    mediaMimeType: sendMime,
    mediaFileName: params.fileName,
    mediaDurationSec: params.durationSec,
    isVoiceNote: params.mediaType === 'audio' ? isVoice : undefined,
    caption: cleanCaption || undefined,
  };

  const list = messagesMap.get(canonical) || [];
  if (!list.some((m) => m.id === msgId)) {
    list.push(chatMsg);
    list.sort((a, b) => a.timestamp - b.timestamp);
    if (list.length > MAX_MESSAGES_PER_CHAT) {
      list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
    }
    messagesMap.set(canonical, list);
  }

  const prevChat = chatsMap.get(canonical);
  const preferredName =
    prevChat?.name && !/^\+?[\d\s()-]+$/.test(prevChat.name.trim())
      ? prevChat.name
      : cleanContactName || prevChat?.name;

  chatsMap.set(canonical, {
    jid: canonical,
    phone: canonical.endsWith('@g.us') ? '' : formatPhoneFromJid(canonical),
    name: getBestChatName(canonical, preferredName),
    isGroup: canonical.endsWith('@g.us'),
    unreadCount: 0,
    lastMessageText: msgText,
    lastMessageTimestamp: nowMs,
    lastMessageFromMe: true,
    profilePicUrl: prevChat?.profilePicUrl,
  });

  scheduleSaveStore();
  emitSse('message', chatMsg);
  emitSse('chats', getWhatsAppChats());

  return chatMsg;
}

export async function getWhatsAppAvatar(jid: string): Promise<string | null> {
  const canonical = resolveCanonicalJid(jid);
  if (!canonical) return null;
  const cached = avatarCache.get(canonical);
  if (cached && Date.now() - cached.fetchedAt < 1000 * 60 * 30) {
    return cached.url;
  }
  if (!sock || connectionStatus !== 'connected') {
    return chatsMap.get(canonical)?.profilePicUrl || null;
  }
  try {
    const url = (await sock.profilePictureUrl(canonical, 'image')) || null;
    avatarCache.set(canonical, { url, fetchedAt: Date.now() });
    const existing = chatsMap.get(canonical);
    if (existing && url) {
      chatsMap.set(canonical, { ...existing, profilePicUrl: url });
    }
    return url;
  } catch {
    avatarCache.set(canonical, { url: null, fetchedAt: Date.now() });
    return null;
  }
}

export function initWhatsAppIfCredsExist(): void {
  if (hasSavedAuthCreds()) {
    void connectWhatsAppSession();
  }
}
