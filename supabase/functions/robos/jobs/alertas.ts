// Alertas por e-mail: resumo diário de prazos para o jurídico e envio das demandas aos escritórios.
import { deveAvisar, quandoVence, resumoProvisao } from '../../_shared/core/index.ts';
import { env } from '../../_shared/env.ts';
import { q, execucao } from '../../_shared/db.ts';
import { calendario, hojeSP } from '../../_shared/calendario.ts';
import { enviarEmail } from '../../_shared/email.ts';
import { layout, tabela, paragrafo, destaque, esc, COR } from '../../_shared/email-layout.ts';
import { enviarChat, chatAtivo, linkApp } from '../../_shared/chat.ts';

const PARA = () => (env('EMAIL_JURIDICO', '') ?? '').split(',').map(s => s.trim()).filter(Boolean);
const br = (s: string) => s.split('-').reverse().join('/');

export async function enviarResumoPrazos() {
  return execucao('alertas', async () => {
    const para = PARA();
    if (!para.length && !chatAtivo()) return { enviado: false, motivo: 'EMAIL_JURIDICO vazio' };
    const hoje = hojeSP();
    const cal = await calendario();
    const ps = await q<any>(`select z.id, z.descricao, z.vencimento::text vencimento, p.numero_cnj, p.parte_contraria, e.nome as escritorio,
        (z.alertado_em at time zone 'America/Sao_Paulo')::date::text ultimo_aviso,
        coalesce(nullif(trim(p.classe), ''), nullif(trim(p.acao), '')) as classe, p.encerrado,
        (r.id <> p.id) as no_principal, r.polo::text polo, r.titular::text titular, r.prognostico::text prognostico,
        r.chance_recuperacao::text chance_recuperacao, r.valor_atualizado::float8 valor
      from prazos z join processos p on p.id = z.processo_id
      join processos r on r.id = coalesce(p.principal_id, p.id)   -- risco e provisão ficam no principal
      left join escritorios e on e.id = z.escritorio_id
      where z.status = 'aberto' order by z.vencimento`);
    // Um aviso por prazo, na véspera; o resto se acompanha pela Agenda.
    const urg = ps.filter(z => deveAvisar(hoje, z.vencimento, z.ultimo_aviso, cal)).map(z => ({ ...z, quando: quandoVence(hoje, z.vencimento, cal) }));
    const [{ n: revisar }] = await q<{ n: number }>("select count(*)::int n from publicacoes where status = 'revisar'");
    if (!urg.length && !revisar) return { enviado: false, motivo: 'nada a alertar' };
    const quando = (t: string) => t === 'hoje' ? '<b>hoje</b>' : t;
    const sub = (t: string) => `<br><span style="font-size:12px;color:${COR.suave}">${esc(t)}</span>`;
    const provisao = (z: any) => { const r = resumoProvisao({ ...z, noPrincipal: z.no_principal }); return `<b>${esc(r.titulo)}</b>${sub(r.detalhe)}`; };
    const linhas = urg.map(z => [
      `<b>${br(z.vencimento)}</b><br><span style="font-size:12px;color:${COR.suave}">${quando(z.quando)}</span>`,
      `<span style="white-space:nowrap">${esc(z.numero_cnj)}</span><br><span style="font-size:12px;color:${COR.suave}">${esc(z.parte_contraria)}</span>${sub('Classe: ' + (z.classe ?? 'não informada'))}`,
      provisao(z), esc(z.descricao), esc(z.escritorio ?? 'Interno')]);
    const link = env('APP_URL');
    const chat = chatAtivo() ? await enviarChat(textoChatResumo(urg, revisar, hoje)) : null;
    const marcar = async () => { if (urg.length) await q('update prazos set alertado_em = now() where id = any($1::uuid[])', [urg.map(z => z.id)]); };
    if (!para.length) {
      if (chat?.ok) await marcar();
      return { enviado: false, motivo: 'EMAIL_JURIDICO vazio', chat: chat?.ok ?? null, erroChat: chat?.erro };
    }
    await enviarEmail({
      para,
      assunto: `Vulp Jus: ${[urg.length && `${urg.length} prazo(s) vencendo`, revisar && `${revisar} publicação(ões) a revisar`].filter(Boolean).join(', ')}`,
      html: layout({
        etiqueta: 'Prazos', tom: 'normal',
        titulo: urg.length ? `${urg.length} prazo${urg.length > 1 ? 's' : ''} vencendo` : 'Publicações a revisar',
        previa: [urg.length && `${urg.length} prazo(s) vencendo`, revisar && `${revisar} publicação(ões) a revisar`].filter(Boolean).join(' · '),
        corpo: ''
          + (urg.length ? tabela(['Vencimento', 'Processo', 'Provisionamento', 'Providência', 'Responsável'], linhas) : '')
          + (revisar ? destaque(`<b>${revisar}</b> publicação(ões) aguardando revisão na caixa de publicações.`) : '')
          + paragrafo(`<span style="font-size:13px;color:${COR.suave}">Enquanto validamos a captura, confira os prazos também no Astrea e no DJEN.</span>`),
        botao: link ? { texto: 'Abrir o Vulp Jus', url: link } : undefined,
      }),
    });
    await marcar();
    return { enviado: true, prazos: urg.length, revisar, chat: chat?.ok ?? null, ...(chat?.erro ? { erroChat: chat.erro } : {}) };
  });
}

const linhaChat = (z: any) => `• ${br(z.vencimento)} (${z.quando}) · ${z.numero_cnj} · ${z.descricao ?? ''} · ${z.escritorio ?? 'Interno'}`;

function textoChatResumo(urg: any[], revisar: number, hoje: string): string {
  const linhas = urg.slice(0, 25).map(linhaChat);
  return [
    `*Vulp Jus · prazos em ${br(hoje)}*`,
    urg.length ? `${urg.length} prazo(s) vencendo.` : '',
    ...linhas,
    urg.length > 25 ? `… e mais ${urg.length - 25} no sistema.` : '',
    revisar ? `${revisar} publicação(ões) aguardando revisão.` : '',
    linkApp(),
  ].filter(Boolean).join('\n');
}

export async function enviarDemandas() {
  return execucao('demandas', async () => {
    const ds = await q<any>(`select d.id, d.assunto, d.mensagem, d.responder_ate::text responder_ate, e.emails, e.contato, p.numero_cnj, p.parte_contraria
      from demandas d join escritorios e on e.id = d.escritorio_id join processos p on p.id = d.processo_id
      where d.enviada_em is null and d.status = 'aberta'`);
    let enviadas = 0, semEmail = 0;
    for (const d of ds) {
      if (!d.emails?.length) { semEmail++; continue; }
      await enviarEmail({
        para: d.emails, cc: PARA(), assunto: d.assunto,
        html: layout({
          etiqueta: 'Demanda do jurídico', titulo: d.assunto,
          corpo: paragrafo(`Olá${d.contato ? ', ' + esc(String(d.contato).split(/[\n-]/)[0].trim()) : ''}.`)
            + paragrafo(esc(d.mensagem).replace(/\n/g, '<br>'))
            + tabela([], [[`<span style="color:${COR.suave}">Processo</span>`, `<b>${esc(d.numero_cnj)}</b>`],
                          [`<span style="color:${COR.suave}">Parte contrária</span>`, esc(d.parte_contraria ?? '')],
                          ...(d.responder_ate ? [[`<span style="color:${COR.suave}">Retorno até</span>`, `<b>${br(d.responder_ate)}</b>`]] : [])])
            + paragrafo('Obrigado,<br>Jurídico Vulp Air'),
          rodape: 'Para responder, basta responder este e-mail. O jurídico da Vulp Air está em cópia.',
        }),
        texto: `Olá${d.contato ? ', ' + String(d.contato).split(/[\n-]/)[0].trim() : ''}.\n\n${d.mensagem}\n\nProcesso: ${d.numero_cnj}\nParte contrária: ${d.parte_contraria ?? ''}\n${d.responder_ate ? 'Pedimos retorno até ' + br(d.responder_ate) + '.\n' : ''}\nObrigado,\nJurídico Vulp Air`,
      });
      await q('update demandas set enviada_em = now() where id = $1', [d.id]);
      enviadas++;
    }
    return { pendentes: ds.length, enviadas, semEmail };
  });
}
