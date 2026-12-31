/**
 * Serviço server-side de envio de emails de convite ABIZMAR.
 * - Suporta Resend API (RESEND_API_KEY) ou webhook SMTP/email configurável (INVITE_EMAIL_WEBHOOK_URL).
 * - Nunca expõe chaves no frontend e escapa HTML contra XSS.
 * - Quando nenhum provedor de email está configurado no servidor, devolve
 *   status 'manual_link_ready' para que o administrador possa partilhar o link seguro.
 */

export interface InviteEmailPayload {
  toEmail: string;
  recipientName: string;
  organizationName: string;
  invitedByName: string;
  roleLabel: string;
  acceptUrl: string;
  expiresAtIso: string;
  customMessage?: string | null;
}

export interface InviteEmailResult {
  sent: boolean;
  provider: 'resend' | 'webhook' | 'none';
  deliveryStatus: 'sent' | 'manual_link_ready' | 'failed';
  error?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getInviteEmailProviderStatus(): {
  configured: boolean;
  provider: 'resend' | 'webhook' | 'none';
} {
  if (process.env.RESEND_API_KEY?.trim()) {
    return { configured: true, provider: 'resend' };
  }
  if (process.env.INVITE_EMAIL_WEBHOOK_URL?.trim()) {
    return { configured: true, provider: 'webhook' };
  }
  return { configured: false, provider: 'none' };
}

export function buildInviteEmailHtml(payload: InviteEmailPayload): string {
  const safeUrl = isSafeHttpUrl(payload.acceptUrl) ? payload.acceptUrl : '#';
  const orgName = escapeHtml(payload.organizationName);
  const inviter = escapeHtml(payload.invitedByName);
  const recipient = escapeHtml(payload.recipientName || payload.toEmail);
  const roleLabel = escapeHtml(payload.roleLabel);
  const expiryLabel = escapeHtml(
    new Date(payload.expiresAtIso).toLocaleString('pt-PT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
  const messageBlock = payload.customMessage?.trim()
    ? `<div style="margin:18px 0;padding:12px 14px;background:#f4f49e;border-left:4px solid #6a381f;border-radius:6px;font-size:13px;color:#6a381f;"><strong>Mensagem:</strong><br/>${escapeHtml(payload.customMessage.trim())}</div>`
    : '';

  return `<!doctype html>
<html lang="pt">
  <body style="margin:0;padding:24px;background:#f4f49e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#6a381f;">
    <div style="max-width:560px;margin:0 auto;background:#ffffb3;border:1px solid rgba(106,56,31,0.2);border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6a381f;">ABIZMAR CRM</p>
      <h1 style="margin:0 0 12px;font-size:22px;color:#6a381f;">Foi convidado(a) para ${orgName}</h1>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.5;">
        Olá ${recipient},<br/>
        <strong>${inviter}</strong> convidou-o(a) para integrar a organização <strong>${orgName}</strong> com a função de <strong>${roleLabel}</strong>.
      </p>
      ${messageBlock}
      <div style="margin:24px 0;text-align:center;">
        <a href="${escapeHtml(safeUrl)}" style="display:inline-block;background:#6a381f;color:#ffffb3;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:10px;">
          Aceitar convite
        </a>
      </div>
      <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:rgba(106,56,31,0.8);">
        Se o botão não funcionar, copie e cole este link seguro no navegador:<br/>
        <span style="word-break:break-all;font-family:monospace;">${escapeHtml(safeUrl)}</span>
      </p>
      <p style="margin:16px 0 0;padding-top:12px;border-top:1px solid rgba(106,56,31,0.18);font-size:11px;color:rgba(106,56,31,0.75);">
        Este convite é único, pessoal (para ${escapeHtml(payload.toEmail)}) e expira em <strong>${expiryLabel}</strong>.
      </p>
    </div>
  </body>
</html>`;
}

export async function sendInvitationEmail(
  payload: InviteEmailPayload,
): Promise<InviteEmailResult> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.EMAIL_FROM?.trim() || 'ABIZMAR <convites@abizmar.com>';
  const webhookUrl = process.env.INVITE_EMAIL_WEBHOOK_URL?.trim();
  const subject = `Convite para ${payload.organizationName} — Função: ${payload.roleLabel}`;
  const html = buildInviteEmailHtml(payload);

  if (resendKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [payload.toEmail],
          subject,
          html,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        return { sent: true, provider: 'resend', deliveryStatus: 'sent' };
      }
      const errText = await res.text().catch(() => '');
      return {
        sent: false,
        provider: 'resend',
        deliveryStatus: 'failed',
        error: `Falha no serviço de email Resend (${res.status})${errText ? `: ${errText.slice(0, 140)}` : ''}.`,
      };
    } catch (err) {
      return {
        sent: false,
        provider: 'resend',
        deliveryStatus: 'failed',
        error: err instanceof Error ? err.message : 'Erro ao contactar Resend.',
      };
    }
  }

  if (webhookUrl && isSafeHttpUrl(webhookUrl)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: payload.toEmail,
          subject,
          html,
          acceptUrl: payload.acceptUrl,
          organizationName: payload.organizationName,
          roleLabel: payload.roleLabel,
          expiresAt: payload.expiresAtIso,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        return { sent: true, provider: 'webhook', deliveryStatus: 'sent' };
      }
      return {
        sent: false,
        provider: 'webhook',
        deliveryStatus: 'failed',
        error: `Webhook de email respondeu com HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        sent: false,
        provider: 'webhook',
        deliveryStatus: 'failed',
        error: err instanceof Error ? err.message : 'Erro ao contactar webhook de email.',
      };
    }
  }

  return {
    sent: false,
    provider: 'none',
    deliveryStatus: 'manual_link_ready',
  };
}
