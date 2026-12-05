import { getSettings } from './db.js';

export interface HandoffNotificationPayload {
  customerName: string;
  customerPhoneDigits: string;
  reasonLabel: string;
  summary: string;
  lastCustomerMessage: string;
}

export function buildWaMeDirectLink(phoneDigits: string, prefillText?: string): string {
  const cleanDigits = phoneDigits.replace(/[^\d]/g, '');
  if (!cleanDigits) return '';
  if (prefillText && prefillText.trim()) {
    return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(prefillText.trim())}`;
  }
  return `https://wa.me/${cleanDigits}`;
}

export function formatWhatsAppGroupAlertText(payload: HandoffNotificationPayload): string {
  const phoneDisplay = payload.customerPhoneDigits
    ? `+${payload.customerPhoneDigits}`
    : 'Número en chat';
  const waLink = payload.customerPhoneDigits
    ? buildWaMeDirectLink(payload.customerPhoneDigits)
    : '';

  return [
    `⚽ *ALERTA DE CLIENTE — SHADY FC*`,
    `👤 *Cliente:* ${payload.customerName || 'Cliente'} (${phoneDisplay})`,
    `📌 *Motivo:* ${payload.reasonLabel}`,
    `📝 *Resumen:* ${payload.summary}`,
    `💬 *Último mensaje:* "${payload.lastCustomerMessage.slice(0, 180)}"`,
    waLink ? `👉 *Abrir chat directo:* ${waLink}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function sendNtfyPushAlert(
  payload: HandoffNotificationPayload
): Promise<{ ok: boolean; error?: string }> {
  const settings = getSettings();
  if (!settings.ntfyEnabled || !settings.ntfyTopic.trim()) {
    return { ok: false, error: 'Notificaciones ntfy desactivadas o sin canal configurado.' };
  }

  const baseUrl = (settings.ntfyServerUrl || 'https://ntfy.sh').replace(/\/+$/, '');
  const topic = settings.ntfyTopic.trim().replace(/^\/+/, '');
  const url = `${baseUrl}/${encodeURIComponent(topic)}`;
  const clickUrl = payload.customerPhoneDigits
    ? buildWaMeDirectLink(payload.customerPhoneDigits)
    : undefined;

  const headers: Record<string, string> = {
    Title: `ShadyFC: ${payload.customerName || 'Cliente listo'} (${payload.reasonLabel})`.replace(
      /[^\x20-\x7E]/g,
      ''
    ),
    Priority: '4',
    Tags: 'soccer,bell',
  };
  if (clickUrl) {
    headers.Click = clickUrl;
  }

  const body = `${payload.summary}\nCliente: ${payload.customerName || 'Sin nombre'} (+${
    payload.customerPhoneDigits || 'N/A'
  })\nTocá esta alerta para abrir su WhatsApp.`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, error: `Servidor ntfy respondió HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo conectar a ntfy.',
    };
  }
}
