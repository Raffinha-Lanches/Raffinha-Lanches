import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  connectWhatsAppSession,
  disconnectWhatsAppSession,
  ensureChatMediaDownloaded,
  fetchWhatsAppMessageMedia,
  getWaMediaFilePath,
  getWhatsAppAvatar,
  getWhatsAppChats,
  getWhatsAppMessages,
  getWhatsAppStatus,
  initWhatsAppIfCredsExist,
  markWhatsAppChatRead,
  registerWhatsAppSseClient,
  sendWhatsAppMediaMessage,
  sendWhatsAppMessage,
} from './whatsappSession.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '25mb' }));

app.get('/api/reverse-geocode', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'Coordenadas inválidas.' });
    return;
  }

  const apiKey =
    process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;

  if (!apiKey) {
    res.status(503).json({
      error: 'Chave da API do Google Maps não configurada no servidor.',
    });
    return;
  }

  try {
    const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
    url.searchParams.append('location.latitude', String(lat));
    url.searchParams.append('location.longitude', String(lng));
    url.searchParams.append('languageCode', 'pt-BR');

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'results.placeId,results.formattedAddress,results.addressComponents',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    const data = (await response.json()) as {
      error?: { status?: string; message?: string };
      results?: Array<{
        placeId?: string;
        formattedAddress?: string;
        addressComponents?: Array<{
          longText?: string;
          shortText?: string;
          types?: string[];
        }>;
      }>;
    };

    if (
      response.status === 429 ||
      data?.error?.status === 'RESOURCE_EXHAUSTED'
    ) {
      res.status(429).json({
        quotaExceeded: true,
        error: 'Cota do Google Maps atingida.',
      });
      return;
    }

    if (!response.ok) {
      res.status(response.status).json({
        error:
          data?.error?.message ||
          `Erro na geocodificação reversa (${response.status}).`,
      });
      return;
    }

    const first = data?.results?.[0];
    if (!first?.formattedAddress) {
      res.status(404).json({
        error: 'Nenhum endereço encontrado para as coordenadas informadas.',
      });
      return;
    }

    const comps = first.addressComponents || [];
    const pickComp = (types: string[], useShort = false): string => {
      for (const t of types) {
        const found = comps.find((c) => (c.types || []).includes(t));
        if (found) {
          return (useShort ? found.shortText : found.longText) || found.longText || '';
        }
      }
      return '';
    };

    const logradouro = pickComp(['route', 'street_address', 'premise']);
    const numero = pickComp(['street_number']);
    const bairro = pickComp(['sublocality_level_1', 'sublocality', 'neighborhood']);
    const cidade = pickComp(['administrative_area_level_2', 'locality']);
    const uf = pickComp(['administrative_area_level_1'], true);
    const cidadeUf = [cidade, uf].filter(Boolean).join('/');
    const cep = pickComp(['postal_code']);

    const line1 = [logradouro, numero].filter(Boolean).join(', ');
    const structuredFormatted = [
      line1,
      bairro,
      cidadeUf,
      cep,
    ]
      .filter(Boolean)
      .join(' - ');

    res.json({
      formattedAddress: structuredFormatted || first.formattedAddress,
      placeId: first.placeId || '',
      components: {
        logradouro,
        numero,
        bairro,
        cidadeUf,
        cep,
      },
    });
  } catch (err) {
    console.error('Reverse geocode proxy error:', err);
    res.status(500).json({
      error: 'Falha ao consultar endereço pelo GPS.',
    });
  }
});

app.get('/api/geocode', async (req, res) => {
  const address = String(req.query.address || '').trim();
  if (address.length < 4) {
    res.status(400).json({ error: 'Endereço inválido para geocodificação.' });
    return;
  }

  const apiKey =
    process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;

  if (!apiKey) {
    res.status(503).json({
      error: 'Chave da API do Google Maps não configurada no servidor.',
    });
    return;
  }

  try {
    const v4Url = new URL(
      `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(address)}`
    );
    v4Url.searchParams.append('languageCode', 'pt-BR');
    v4Url.searchParams.append('regionCode', 'BR');

    const v4Res = await fetch(v4Url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.formattedAddress,results.location',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    const v4Data = (await v4Res.json()) as {
      error?: { status?: string; message?: string };
      results?: Array<{
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
      }>;
    };

    if (
      v4Res.status === 429 ||
      v4Data?.error?.status === 'RESOURCE_EXHAUSTED'
    ) {
      res.status(429).json({
        quotaExceeded: true,
        error: 'Cota do Google Maps atingida.',
      });
      return;
    }

    const firstV4 = v4Data?.results?.[0];
    if (
      v4Res.ok &&
      typeof firstV4?.location?.latitude === 'number' &&
      typeof firstV4?.location?.longitude === 'number'
    ) {
      res.json({
        lat: firstV4.location.latitude,
        lng: firstV4.location.longitude,
        formattedAddress: firstV4.formattedAddress || address,
      });
      return;
    }

    res.status(404).json({
      error:
        v4Data?.error?.message ||
        'Não foi possível obter as coordenadas deste endereço.',
    });
  } catch (err) {
    console.error('Geocode proxy error:', err);
    res.status(500).json({
      error: 'Falha ao consultar coordenadas do endereço.',
    });
  }
});

function normalizeMetaWhatsAppDigits(rawPhone: string): string | null {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (digits.length < 12 || digits.length > 15) return null;
  return digits;
}

function verifyOptionalApiKey(req: express.Request, res: express.Response): boolean {
  const expectedKey = (process.env.APP_API_KEY || '').trim();
  if (!expectedKey) return true;
  const providedKey = String(req.headers['x-api-key'] || '').trim();
  if (providedKey !== expectedKey) {
    res.status(401).json({ error: 'Não autorizado (x-api-key inválido).' });
    return false;
  }
  return true;
}

async function handleMetaSyncRequest(
  rawPhoneNumberIdInput: string,
  rawWabaIdInput: string,
  res: express.Response
): Promise<void> {
  const token = (process.env.META_WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!token) {
    res.status(503).json({
      missingToken: true,
      error:
        'META_WHATSAPP_ACCESS_TOKEN não configurado nas variáveis de ambiente do servidor.',
    });
    return;
  }

  const apiVersion = (process.env.META_API_VERSION || 'v21.0').trim();
  const rawPhoneNumberId = (
    rawPhoneNumberIdInput ||
    process.env.META_PHONE_NUMBER_ID ||
    ''
  ).trim();
  const rawWabaId = rawWabaIdInput.trim();

  if (!/^\d{5,32}$/.test(rawPhoneNumberId)) {
    res.status(400).json({
      error:
        'Informe um Phone Number ID válido do Meta (somente números, 5 a 32 dígitos).',
    });
    return;
  }

  if (rawWabaId && !/^\d{5,32}$/.test(rawWabaId)) {
    res.status(400).json({
      error: 'WABA ID inválido (informe somente números).',
    });
    return;
  }

  try {
    const phoneUrl = new URL(
      `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${rawPhoneNumberId}`
    );
    phoneUrl.searchParams.set(
      'fields',
      'id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status'
    );

    const phoneRes = await fetch(phoneUrl.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const phoneData = (await phoneRes.json()) as {
      id?: string;
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      code_verification_status?: string;
      name_status?: string;
      error?: { message?: string; code?: number };
    };

    if (!phoneRes.ok) {
      res.status(phoneRes.status).json({
        error:
          phoneData?.error?.message ||
          `Erro ao consultar dados no Meta (${phoneRes.status}).`,
      });
      return;
    }

    let templates: Array<{
      name: string;
      status: string;
      language: string;
      category?: string;
    }> = [];

    if (rawWabaId) {
      const tplUrl = new URL(
        `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${rawWabaId}/message_templates`
      );
      tplUrl.searchParams.set('fields', 'name,status,language,category');
      tplUrl.searchParams.set('limit', '25');

      const tplRes = await fetch(tplUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (tplRes.ok) {
        const tplJson = (await tplRes.json()) as {
          data?: Array<{
            name?: string;
            status?: string;
            language?: string;
            category?: string;
          }>;
        };
        templates = (tplJson.data || [])
          .filter((t) => typeof t.name === 'string' && t.name.length > 0)
          .map((t) => ({
            name: String(t.name),
            status: String(t.status || ''),
            language: String(t.language || 'pt_BR'),
            category: t.category ? String(t.category) : undefined,
          }));
      }
    }

    res.json({
      ok: true,
      phoneNumberId: phoneData.id || rawPhoneNumberId,
      displayPhoneNumber: phoneData.display_phone_number || '',
      verifiedName: phoneData.verified_name || '',
      qualityRating: phoneData.quality_rating || '',
      codeVerificationStatus: phoneData.code_verification_status || '',
      nameStatus: phoneData.name_status || '',
      templates,
    });
  } catch (err) {
    console.error('Meta status proxy error:', err);
    res.status(500).json({
      error: 'Falha de comunicação ao consultar o Meta WhatsApp Cloud API.',
    });
  }
}

async function handleMetaSendRequest(
  req: express.Request,
  res: express.Response
): Promise<void> {
  if (!verifyOptionalApiKey(req, res)) return;

  const token = (process.env.META_WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!token) {
    res.status(503).json({
      missingToken: true,
      error:
        'META_WHATSAPP_ACCESS_TOKEN não configurado nas variáveis de ambiente do servidor.',
    });
    return;
  }

  const apiVersion = (process.env.META_API_VERSION || 'v21.0').trim();
  const body = (req.body || {}) as {
    phoneNumberId?: string;
    to?: string;
    templateName?: string;
    templateLanguage?: string;
    templateLang?: string;
    customerName?: string;
    orderNumber?: number | string;
    orderCode?: number | string;
    motoboyName?: string;
    text?: string;
    messageText?: string;
  };

  const phoneNumberId = String(
    body.phoneNumberId || process.env.META_PHONE_NUMBER_ID || ''
  ).trim();
  if (!/^\d{5,32}$/.test(phoneNumberId)) {
    res.status(400).json({
      error: 'Phone Number ID do Meta inválido ou não informado.',
    });
    return;
  }

  const normalizedTo = normalizeMetaWhatsAppDigits(String(body.to || ''));
  if (!normalizedTo) {
    res.status(400).json({
      error: 'Telefone de destino inválido. Informe DDD + número.',
    });
    return;
  }

  const templateName = String(body.templateName || '').trim();
  const templateLanguage = String(
    body.templateLanguage || body.templateLang || 'pt_BR'
  ).trim();

  let metaPayload: Record<string, unknown>;
  if (templateName) {
    if (!/^[a-z0-9_]{1,80}$/.test(templateName)) {
      res.status(400).json({
        error:
          'Nome do template inválido (use apenas letras minúsculas, números e underline).',
      });
      return;
    }
    if (!/^[a-zA-Z_]{2,16}$/.test(templateLanguage)) {
      res.status(400).json({
        error: 'Código de idioma do template inválido (ex: pt_BR).',
      });
      return;
    }

    const parameters: Array<{ type: 'text'; text: string }> = [];
    const cName = String(body.customerName || '').trim().slice(0, 80);
    const ordNum = String(body.orderNumber || body.orderCode || '').trim().slice(0, 20);
    const motoName = String(body.motoboyName || '').trim().slice(0, 80);

    if (templateName !== 'hello_world') {
      if (cName) parameters.push({ type: 'text', text: cName });
      if (ordNum) parameters.push({ type: 'text', text: ordNum });
      if (motoName) parameters.push({ type: 'text', text: motoName });
    }

    metaPayload = {
      messaging_product: 'whatsapp',
      to: normalizedTo,
      type: 'template',
      template: {
        name: templateName,
        language: { code: templateLanguage },
        ...(parameters.length > 0
          ? {
              components: [
                {
                  type: 'body',
                  parameters,
                },
              ],
            }
          : {}),
      },
    };
  } else {
    const safeText = String(body.text || body.messageText || '')
      .trim()
      .slice(0, 1000);
    if (!safeText) {
      res.status(400).json({
        error: 'Informe um texto ou nome de template aprovado no Meta.',
      });
      return;
    }
    metaPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizedTo,
      type: 'text',
      text: {
        preview_url: false,
        body: safeText,
      },
    };
  }

  try {
    const sendUrl = `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${phoneNumberId}/messages`;
    const metaRes = await fetch(sendUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metaPayload),
    });

    const metaJson = (await metaRes.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number };
    };

    if (!metaRes.ok) {
      res.status(metaRes.status).json({
        error:
          metaJson?.error?.message ||
          `Meta Cloud API retornou HTTP ${metaRes.status}.`,
      });
      return;
    }

    res.json({
      ok: true,
      messageId: metaJson?.messages?.[0]?.id || '',
      to: normalizedTo,
    });
  } catch (err) {
    console.error('Meta send proxy error:', err);
    res.status(500).json({
      error: 'Falha ao enviar mensagem pelo Meta WhatsApp Cloud API.',
    });
  }
}

app.get('/api/whatsapp/meta/status', async (req, res) => {
  if (!verifyOptionalApiKey(req, res)) return;
  await handleMetaSyncRequest(
    String(req.query.phoneNumberId || ''),
    String(req.query.wabaId || ''),
    res
  );
});

app.post('/whatsapp/sync', async (req, res) => {
  if (!verifyOptionalApiKey(req, res)) return;
  const body = (req.body || {}) as { phoneNumberId?: string; wabaId?: string };
  await handleMetaSyncRequest(
    String(body.phoneNumberId || ''),
    String(body.wabaId || ''),
    res
  );
});

app.post('/api/whatsapp/meta/send', handleMetaSendRequest);
app.post('/whatsapp/send', handleMetaSendRequest);

// WhatsApp Web QR Code (Conexão Direta via Baileys Multi-Device)
app.get('/api/whatsapp/qr/status', (_req, res) => {
  res.json(getWhatsAppStatus());
});

app.post('/api/whatsapp/qr/connect', async (req, res) => {
  try {
    const body = (req.body || {}) as { forceNewQr?: boolean };
    const status = await connectWhatsAppSession({
      forceNewQr: Boolean(body.forceNewQr),
    });
    res.json(status);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao iniciar conexão QR do WhatsApp.',
    });
  }
});

app.post('/api/whatsapp/qr/disconnect', async (req, res) => {
  try {
    const body = (req.body || {}) as { clearStore?: boolean };
    const status = await disconnectWhatsAppSession({
      clearStore: Boolean(body.clearStore),
    });
    res.json(status);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao desconectar sessão do WhatsApp.',
    });
  }
});

app.get('/api/whatsapp/qr/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const unregister = registerWhatsAppSseClient(res);
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unregister();
  });
});

app.get('/api/whatsapp/qr/chats', (_req, res) => {
  res.json({ chats: getWhatsAppChats() });
});

app.get('/api/whatsapp/qr/messages', async (req, res) => {
  const jid = String(req.query.jid || '').trim();
  if (!jid) {
    res.status(400).json({ error: 'Parâmetro jid é obrigatório.' });
    return;
  }
  try {
    const messages = await ensureChatMediaDownloaded(jid);
    res.json({ jid, messages });
  } catch {
    res.json({ jid, messages: getWhatsAppMessages(jid) });
  }
});

app.get('/api/whatsapp/qr/media/:fileName', (req, res) => {
  const filePath = getWaMediaFilePath(String(req.params.fileName || ''));
  if (!filePath) {
    res.status(404).json({ error: 'Mídia não encontrada.' });
    return;
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(filePath);
});

app.post('/api/whatsapp/qr/media-fetch', async (req, res) => {
  try {
    const body = (req.body || {}) as { jid?: string; id?: string };
    const jid = String(body.jid || '').trim();
    const id = String(body.id || '').trim();
    if (!jid || !id) {
      res.status(400).json({ error: 'Parâmetros jid e id são obrigatórios.' });
      return;
    }
    const updated = await fetchWhatsAppMessageMedia(jid, id);
    if (!updated || !updated.mediaUrl) {
      res.status(404).json({
        error: 'Mídia indisponível ou expirada no histórico do WhatsApp.',
      });
      return;
    }
    res.json({ ok: true, message: updated });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao carregar mídia do WhatsApp.',
    });
  }
});

app.post('/api/whatsapp/qr/read', (req, res) => {
  const body = (req.body || {}) as { jid?: string };
  const jid = String(body.jid || '').trim();
  if (!jid) {
    res.status(400).json({ error: 'Parâmetro jid é obrigatório.' });
    return;
  }
  markWhatsAppChatRead(jid);
  res.json({ ok: true });
});

app.post('/api/whatsapp/qr/send', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      jid?: string;
      to?: string;
      text?: string;
      contactName?: string;
    };
    const sent = await sendWhatsAppMessage({
      jid: body.jid,
      to: body.to,
      text: String(body.text || ''),
      contactName: body.contactName ? String(body.contactName) : undefined,
    });
    res.json({ ok: true, message: sent });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Falha ao enviar mensagem pelo WhatsApp.',
    });
  }
});

app.post('/api/whatsapp/qr/send-media', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      jid?: string;
      to?: string;
      mediaType?: 'image' | 'audio';
      dataBase64?: string;
      mimeType?: string;
      caption?: string;
      fileName?: string;
      isVoiceNote?: boolean;
      durationSec?: number;
      contactName?: string;
    };
    if (body.mediaType !== 'image' && body.mediaType !== 'audio') {
      res.status(400).json({ error: 'Tipo de mídia inválido (image ou audio).' });
      return;
    }
    const sent = await sendWhatsAppMediaMessage({
      jid: body.jid,
      to: body.to,
      mediaType: body.mediaType,
      dataBase64: String(body.dataBase64 || ''),
      mimeType: body.mimeType ? String(body.mimeType) : undefined,
      caption: body.caption ? String(body.caption) : undefined,
      fileName: body.fileName ? String(body.fileName) : undefined,
      isVoiceNote: body.isVoiceNote,
      durationSec:
        typeof body.durationSec === 'number' ? body.durationSec : undefined,
      contactName: body.contactName ? String(body.contactName) : undefined,
    });
    res.json({ ok: true, message: sent });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Falha ao enviar mídia pelo WhatsApp.',
    });
  }
});

app.get('/api/whatsapp/qr/avatar', async (req, res) => {
  const jid = String(req.query.jid || '').trim();
  if (!jid) {
    res.status(400).json({ error: 'Parâmetro jid é obrigatório.' });
    return;
  }
  const url = await getWhatsAppAvatar(jid);
  res.json({ url });
});

async function startServer() {
  initWhatsAppIfCredsExist();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(async (req, res, next) => {
      if (req.path === '/@vite/client') {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (result?.code) {
            const patched = result.code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled */'
            );
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.send(patched);
            return;
          }
        } catch {
          // Fall back to default Vite middleware
        }
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use('/Raffinha-Lanches', express.static(distDir));
      app.use('/RaffinhaLanches', express.static(distDir));
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
