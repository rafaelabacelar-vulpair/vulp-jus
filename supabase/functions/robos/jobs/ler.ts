// Leitura das publicações novas (Gemini por padrão; regras como reserva).
// O resultado é sempre sugestão: o prazo só nasce quando alguém do jurídico confirma.
import { parseCnj } from '../../_shared/core/index.ts';
import { env } from '../../_shared/env.ts';
import { q, execucao, log } from '../../_shared/db.ts';
import { lerPublicacao } from '../../_shared/leitura/index.ts';
import { enviarChat, chatAtivo, linkApp } from '../../_shared/chat.ts';

export async function lerPublicacoes(limite = Number(env('LEITURA_LOTE', '25'))) {
  return execucao('ler', async () => {
    const pend = await q<{ id: string; texto: string; numero_cnj: string | null }>(
      "select id, texto, numero_cnj from publicacoes where lida_em is null and status = 'revisar' order by disponibilizada_em limit $1", [limite]);
    let lidas = 0, conferir = 0, porRegras = 0;
    const urgentes: string[] = [];
    for (const p of pend) {
      try {
        const c = p.numero_cnj ? parseCnj(p.numero_cnj) : null;
        const r = await lerPublicacao(p.texto, { numero: p.numero_cnj, justica: c?.segmento === 5 ? 'trabalho' : c ? 'comum' : null });
        await q(`update publicacoes set tipo_ato=$2, providencia=$3, prazo_dias=$4, contagem=$5, urgente=(urgente or $6), resumo=$7,
                   modelo=$8, conferir=$9, motivo_conferir=$10, lida_em=now() where id=$1`,
          [p.id, r.tipo_ato, r.providencia, r.prazo_dias, r.contagem, r.urgente, r.resumo, r.modelo, r.conferir, r.motivo ?? null]);
        lidas++; if (r.conferir) conferir++; if (r.modelo === 'regras') porRegras++;
        if (r.urgente) urgentes.push(`• ${p.numero_cnj ?? 'sem número'} · ${r.tipo_ato ?? 'ato'}${r.prazo_dias ? ` · prazo sugerido de ${r.prazo_dias} dia(s) ${r.contagem === 'corridos' ? 'corridos' : 'úteis'}` : ''}\n   ${(r.resumo ?? '').slice(0, 240)}`);
      } catch (e) { log('ler', p.id, String(e)); }
    }
    let chat: { ok: boolean; erro?: string } | null = null;
    if (urgentes.length && chatAtivo())
      chat = await enviarChat([`*Vulp Jus · ${urgentes.length} publicação(ões) urgente(s)*`, ...urgentes.slice(0, 15),
        'Confira e confirme o prazo na caixa de Publicações.', linkApp()].filter(Boolean).join('\n'));
    return { pendentes: pend.length, lidas, paraConferir: conferir, lidasPorRegras: porRegras, urgentes: urgentes.length,
      ...(chat ? { chat: chat.ok, ...(chat.erro ? { erroChat: chat.erro } : {}) } : {}) };
  });
}
