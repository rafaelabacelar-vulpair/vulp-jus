// Alerta de falha dos robôs.
// - Na PRIMEIRA falha de um robô sai um e-mail na hora, explicando o que fazer.
// - Enquanto continuar falhando, repete no máximo uma vez a cada 24 horas (sem encher a caixa).
// - Quando volta a funcionar depois de um alerta, sai um e-mail curto avisando.
// Destinatários: EMAIL_ADMIN (quem cuida do sistema); se vazio, EMAIL_JURIDICO.
import { env } from './env.ts';
import { q, log } from './db.ts';
import { enviarEmail } from './email.ts';
import { layout, paragrafo, destaque, esc } from './email-layout.ts';

export const NOMES: Record<string, string> = {
  djen: 'Captura de publicações (DJEN)', djen_carteira: 'Varredura da carteira no DJEN', ler: 'Leitura das publicações',
  datajud: 'Andamentos (DataJud)', indices: 'Índices de correção (Banco Central)', valores: 'Recálculo dos valores',
  alertas: 'Resumo diário de prazos', demandas: 'Envio de demandas aos escritórios', convites: 'Envio de convites de acesso',
  chat_prazos: 'Lembrete de prazos no Google Chat',
  domicilio: 'Comunicações do Domicílio Judicial Eletrônico',
  djen_partes: 'Parte contrária e polo pelas publicações',
};

function oQueFazer(job: string, erro: string): string {
  const http = Number(erro.match(/HTTP (\d{3})/)?.[1] ?? 0);
  if (job === 'datajud' && (http === 401 || http === 403 || /DATAJUD_API_KEY|chave/i.test(erro)))
    return `O CNJ provavelmente trocou a chave pública do DataJud. Para corrigir (5 minutos):<br>
      1. Abra <b>datajud-wiki.cnj.jus.br/api-publica/acesso</b> e copie a chave nova (o texto depois de "APIKey").<br>
      2. No Supabase, vá em Edge Functions &gt; Secrets e troque o valor de <b>DATAJUD_API_KEY</b>.<br>
      3. Não precisa fazer mais nada: na próxima rodada (até 30 minutos) o robô volta sozinho e você recebe um aviso.`;
  if (job.startsWith('djen') && http === 403)
    return 'O DJEN recusou o acesso. Ele só aceita chamadas do Brasil: confira se o agendamento envia o cabeçalho x-region: sa-east-1 e rode o robô "diagnostico".';
  if (job.startsWith('djen'))
    return 'O DJEN costuma ficar instável em alguns horários. O robô tenta de novo sozinho na próxima rodada. Se continuar falhando por mais de um dia, confira as publicações direto no site do DJEN até resolver.';
  if (job === 'ler')
    return 'A leitura por IA falhou (chave do Gemini inválida ou cota do dia esgotada). As publicações continuam chegando e ficam para revisão manual. Confira GEMINI_API_KEY em Edge Functions &gt; Secrets.';
  if (job === 'indices')
    return 'O Banco Central não respondeu. Os valores continuam com os últimos índices e o robô tenta de novo amanhã.';
  if (job === 'convites' && /APP_URL/.test(erro))
    return 'Falta o segredo APP_URL (o endereço do sistema), que vai como link no convite. Cadastre em Edge Functions &gt; Secrets.';
  if (job === 'alertas' || job === 'demandas' || job === 'convites')
    return 'O envio de e-mail falhou. Confira BREVO_API_KEY e se o remetente continua verificado no Brevo.';
  return 'Veja o detalhe abaixo. Na dúvida, rode o robô "diagnostico" para ver qual fonte está fora.';
}

const destinatarios = () =>
  (env('EMAIL_ADMIN') || env('EMAIL_JURIDICO') || '').split(',').map(s => s.trim()).filter(Boolean);

/** Chamado por `execucao()` quando um robô termina com erro. Nunca lança. */
export async function avisarFalha(job: string, execId: number, erro: string): Promise<boolean> {
  try {
    const para = destinatarios();
    if (!para.length) return false;
    // Já avisamos desta mesma sequência de falhas nas últimas 24 horas?
    const ja = await q(`select 1 from execucoes e where e.job = $1 and e.id <> $2 and e.status = 'erro'
        and (e.resumo->>'alertado')::boolean and e.iniciado_em > now() - interval '24 hours'
        and e.id > coalesce((select max(id) from execucoes where job = $1 and status = 'ok'), 0) limit 1`, [job, execId]);
    if (ja.length) return false;
    const nome = NOMES[job] ?? job;
    const app = env('APP_URL');
    await enviarEmail({
      para,
      assunto: `Vulp Jus: o robô "${nome}" falhou`,
      html: layout({
        tom: 'alerta', etiqueta: 'Alerta do sistema', titulo: `${nome} falhou`,
        previa: 'O que aconteceu e o que fazer.',
        corpo: paragrafo(`A rodada de ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} terminou com erro.`)
          + destaque(oQueFazer(job, erro), 'alerta')
          + paragrafo(`<span style="font-size:12px;color:#4a6370">Detalhe técnico: ${esc(erro.slice(0, 400))}</span>`)
          + paragrafo('Enquanto continuar falhando, você recebe no máximo um aviso por dia. Quando voltar a funcionar, chega um e-mail avisando.'),
        botao: app ? { texto: 'Abrir o Vulp Jus', url: app } : undefined,
      }),
    });
    await q(`update execucoes set resumo = coalesce(resumo, '{}'::jsonb) || '{"alertado":true}'::jsonb where id = $1`, [execId]);
    return true;
  } catch (e) { log('alerta-falha', job, String(e)); return false; }
}

/** Chamado por `execucao()` quando um robô termina bem: avisa se ele estava em falha alertada. Nunca lança. */
export async function avisarRecuperacao(job: string, execId: number) {
  try {
    const para = destinatarios();
    if (!para.length) return;
    const estava = await q(`select 1 from execucoes e where e.job = $1 and e.id < $2 and e.status = 'erro'
        and (e.resumo->>'alertado')::boolean
        and e.id > coalesce((select max(id) from execucoes where job = $1 and status = 'ok' and id < $2), 0) limit 1`, [job, execId]);
    if (!estava.length) return;
    const nome = NOMES[job] ?? job;
    await enviarEmail({
      para,
      assunto: `Vulp Jus: "${nome}" voltou a funcionar`,
      html: layout({
        etiqueta: 'Resolvido', titulo: `${nome} voltou a funcionar`,
        corpo: paragrafo('A última rodada terminou sem erro. Não precisa fazer mais nada: o robô retoma de onde parou.'),
      }),
    });
  } catch (e) { log('alerta-recuperacao', job, String(e)); }
}
