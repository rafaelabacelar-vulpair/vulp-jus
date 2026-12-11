// Envio de e-mail por HTTP (Edge Functions não abrem conexões SMTP de forma confiável).
// EMAIL_PROVEDOR=brevo (padrão) ou resend.
//   brevo:  plano gratuito com 300 e-mails/dia; o remetente é verificado clicando num link enviado a ele (sem DNS).
//   resend: exige verificar o domínio por DNS.
import { env } from './env.ts';

export interface Email { para: string[]; cc?: string[]; assunto: string; html?: string; texto?: string }

function remetente() {
  const r = env('EMAIL_REMETENTE', 'Jurídico Vulp Air <juridico@vulpair.com.br>')!;
  const m = r.match(/^(.*)<(.+)>$/);
  return m ? { name: m[1].trim(), email: m[2].trim() } : { name: 'Vulp Jus', email: r.trim() };
}

export async function enviarEmail(m: Email): Promise<void> {
  const provedor = env('EMAIL_PROVEDOR', 'brevo');
  let r: Response;
  if (provedor === 'resend') {
    const chave = env('RESEND_API_KEY');
    if (!chave) throw new Error('RESEND_API_KEY não definida');
    const de = remetente();
    r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: `${de.name} <${de.email}>`, to: m.para, cc: m.cc?.length ? m.cc : undefined, subject: m.assunto, html: m.html, text: m.texto }),
    });
  } else {
    const chave = env('BREVO_API_KEY');
    if (!chave) throw new Error('BREVO_API_KEY não definida');
    r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': chave, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: remetente(), to: m.para.map(email => ({ email })), cc: m.cc?.length ? m.cc.map(email => ({ email })) : undefined,
        subject: m.assunto, htmlContent: m.html, textContent: m.texto ?? (m.html ? undefined : ' '),
      }),
    });
  }
  if (!r.ok) throw new Error(`E-mail não enviado (${provedor}): HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
}
