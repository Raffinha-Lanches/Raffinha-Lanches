export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const requestOrigin = request.headers.get("Origin") || "";
    const configuredOrigin = (env.ALLOWED_ORIGIN || "*").trim();

    let allowOrigin = "*";
    if (configuredOrigin !== "*") {
      const allowedList = configuredOrigin
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean);
      allowOrigin = allowedList.includes(requestOrigin)
        ? requestOrigin
        : allowedList[0] || "https://raffinha-lanches.github.io";
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-api-key",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/") {
      return jsonResponse(
        { ok: true, service: "rafinha-lanches-whatsapp-meta-worker" },
        200,
        corsHeaders
      );
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Método não permitido" }, 405, corsHeaders);
    }

    // Proteção simples por chave de rota (opcional, mas recomendada)
    if (env.APP_API_KEY) {
      const clientKey = request.headers.get("x-api-key");
      if (clientKey !== env.APP_API_KEY) {
        return jsonResponse({ error: "Não autorizado" }, 401, corsHeaders);
      }
    }

    const token = (env.META_WHATSAPP_ACCESS_TOKEN || "").trim();
    const apiVersion = (env.META_API_VERSION || "v21.0").trim();

    if (!token) {
      return jsonResponse(
        { error: "META_WHATSAPP_ACCESS_TOKEN não configurado na nuvem" },
        500,
        corsHeaders
      );
    }

    try {
      const body = await request.json();

      // ROTA 1: Puxar dados do número e templates na Meta (botão "Puxar Dados do Meta")
      if (path === "/whatsapp/sync" || path === "/api/whatsapp/meta/status") {
        const cleanPhoneId = String(
          body.phoneNumberId || env.META_PHONE_NUMBER_ID || ""
        ).replace(/\D/g, "");
        const cleanWabaId = String(body.wabaId || "").replace(/\D/g, "");

        if (!cleanPhoneId) {
          return jsonResponse(
            { error: "phoneNumberId é obrigatório" },
            400,
            corsHeaders
          );
        }

        const metaRes = await fetch(
          `https://graph.facebook.com/${apiVersion}/${cleanPhoneId}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        const data = await metaRes.json();
        if (!metaRes.ok) {
          return jsonResponse(
            {
              error:
                data?.error?.message || "Erro ao consultar dados na Meta",
              details: data,
            },
            metaRes.status,
            corsHeaders
          );
        }

        let templates = [];
        if (cleanWabaId) {
          const tplRes = await fetch(
            `https://graph.facebook.com/${apiVersion}/${cleanWabaId}/message_templates?fields=name,status,language,category&limit=25`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          if (tplRes.ok) {
            const tplJson = await tplRes.json();
            templates = (tplJson.data || [])
              .filter((t) => typeof t.name === "string" && t.name.length > 0)
              .map((t) => ({
                name: String(t.name),
                status: String(t.status || ""),
                language: String(t.language || "pt_BR"),
                category: t.category ? String(t.category) : undefined,
              }));
          }
        }

        return jsonResponse(
          {
            ok: true,
            phoneNumberId: data.id || cleanPhoneId,
            displayPhoneNumber: data.display_phone_number || "",
            verifiedName: data.verified_name || "",
            qualityRating: data.quality_rating || "",
            codeVerificationStatus: data.code_verification_status || "",
            nameStatus: data.name_status || "",
            templates,
          },
          200,
          corsHeaders
        );
      }

      // ROTA 2: Enviar mensagem automática para o cliente
      if (path === "/whatsapp/send" || path === "/api/whatsapp/meta/send") {
        const phoneNumberId = String(
          body.phoneNumberId || env.META_PHONE_NUMBER_ID || ""
        ).replace(/\D/g, "");
        const to = body.to;
        const templateName = String(body.templateName || "").trim();
        const templateLang = String(
          body.templateLang || body.templateLanguage || "pt_BR"
        ).trim();
        const customerName = String(body.customerName || "").trim();
        const orderCode = String(
          body.orderCode || body.orderNumber || ""
        ).trim();
        const motoboyName = String(body.motoboyName || "").trim();
        const messageText = String(body.messageText || body.text || "").trim();

        const cleanPhone = normalizeWhatsAppPhone(to);
        if (!phoneNumberId || !cleanPhone) {
          return jsonResponse(
            {
              error:
                "phoneNumberId e número do cliente (to) com DDD são obrigatórios",
            },
            400,
            corsHeaders
          );
        }

        let payload;
        if (templateName) {
          const parameters = [];
          if (templateName !== "hello_world") {
            if (customerName) {
              parameters.push({ type: "text", text: customerName.slice(0, 80) });
            }
            if (orderCode) {
              parameters.push({ type: "text", text: orderCode.slice(0, 20) });
            }
            if (motoboyName) {
              parameters.push({ type: "text", text: motoboyName.slice(0, 80) });
            }
          }

          payload = {
            messaging_product: "whatsapp",
            to: cleanPhone,
            type: "template",
            template: {
              name: templateName,
              language: { code: templateLang || "pt_BR" },
              ...(parameters.length > 0
                ? {
                    components: [
                      {
                        type: "body",
                        parameters,
                      },
                    ],
                  }
                : {}),
            },
          };
        } else {
          payload = {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: cleanPhone,
            type: "text",
            text: {
              preview_url: false,
              body:
                messageText ||
                `Olá ${customerName || "cliente"}, seu pedido #${orderCode} saiu para entrega!`,
            },
          };
        }

        const sendRes = await fetch(
          `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
          }
        );

        const result = await sendRes.json();
        if (!sendRes.ok) {
          return jsonResponse(
            {
              error:
                result?.error?.message || "Falha ao enviar pela Meta",
              details: result,
            },
            sendRes.status,
            corsHeaders
          );
        }

        return jsonResponse(
          {
            ok: true,
            messageId: result?.messages?.[0]?.id || "",
            to: cleanPhone,
            result,
          },
          200,
          corsHeaders
        );
      }

      return jsonResponse({ error: "Rota não encontrada" }, 404, corsHeaders);
    } catch (err) {
      return jsonResponse(
        { error: "Erro interno", message: err?.message || "Erro desconhecido" },
        500,
        corsHeaders
      );
    }
  },
};

function normalizeWhatsAppPhone(rawPhone) {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (digits.length < 12 || digits.length > 15) return "";
  return digits;
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}
