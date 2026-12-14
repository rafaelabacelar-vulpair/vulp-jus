// Mensagens no espaço do Google Chat do jurídico, por webhook de entrada.
// O link do webhook fica só no segredo GCHAT_WEBHOOK_URL (quem tem o link consegue postar no espaço).
// Sem o segredo, nada é enviado e os robôs seguem normalmente.
import { env } from './env.ts';
import { log } from './db.ts';

export const chatAtivo = () => !!env('GCHAT_WEBHOOK_URL');

/** Formatação do Google Chat: *negrito*, _itálico_, <url|texto>. Devolve erro em vez de lançar. */
export async function enviarChat(texto: string, fio?: string): Promise<{ ok: boolean; erro?: string }> {
  const url = env('GCHAT_WEBHOOK_URL');
  if (!url) return { ok: false, erro: 'GCHAT_WEBHOOK_URL não definido' };
  const alvo = fio ? `${url}&threadKey=${encodeURIComponent(fio)}&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD` : url;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(alvo, {
        method: 'POST', signal: AbortSignal.timeout(15_000),
        headers: { 'content-type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ text: texto.slice(0, 30_000) }),
      });
      if (r.ok) return { ok: true };
      const erro = `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (r.status !== 429 && r.status < 500) { log('chat', erro); return { ok: false, erro }; }
    } catch (e) { if (i === 2) return { ok: false, erro: e instanceof Error ? e.message : String(e) }; }
    await new Promise(r => setTimeout(r, 1500 * (i + 1))); // o Chat aceita cerca de 1 mensagem por segundo por espaço
  }
  return { ok: false, erro: 'Google Chat não respondeu' };
}

export const linkApp = (texto = 'Abrir o Vulp Jus') => { const u = env('APP_URL'); return u ? `<${u}|${texto}>` : ''; };
