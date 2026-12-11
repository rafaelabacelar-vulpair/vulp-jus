import { env } from '../../_shared/env.ts';
// Andamentos pela API Pública do DataJud (CNJ).
// A chave é pública, mas o CNJ pode trocá-la: mantenha DATAJUD_API_KEY atualizada (datajud-wiki.cnj.jus.br/api-publica/acesso).
import { createHash } from 'node:crypto';
import { parseCnj, aliasDatajud } from '../../_shared/core/index.ts';
import { q, execucao, log } from '../../_shared/db.ts';
import { getJson, pausa } from '../../_shared/http.ts';

const BASE = env('DATAJUD_URL', 'https://api-publica.datajud.cnj.jus.br')!;
const KEY = env('DATAJUD_API_KEY');

interface Movimento { codigo?: number; nome?: string; dataHora?: string; complementosTabelados?: { nome?: string; descricao?: string }[] }

// Lote pequeno e orçamento de tempo: a Edge Function do plano gratuito é cortada depois de poucos minutos,
// e o DataJud às vezes demora. O robô para sozinho antes do limite e continua na próxima rodada.
const ORCAMENTO_MS = Number(env('DATAJUD_ORCAMENTO_MS', '75000'));

export async function atualizarDatajud(lote = Number(env('DATAJUD_LOTE', '15'))) {
  return execucao('datajud', async () => {
    if (!KEY) throw new Error('A chave DATAJUD_API_KEY não está definida nos segredos das Edge Functions');
    // Os mais antigos primeiro: cada execução avança pela carteira.
    const ps = await q<{ id: string; numero_cnj: string }>(
      'select id, numero_cnj from processos where not encerrado order by datajud_consultado_em nulls first limit $1', [lote]);
    const inicio = Date.now();
    let consultados = 0, novos = 0, semEndpoint = 0, naoEncontrados = 0, falhas = 0, adiados = 0;
    let ultimoErro = '';
    for (const p of ps) {
      if (Date.now() - inicio > ORCAMENTO_MS) { adiados++; continue; }
      const c = parseCnj(p.numero_cnj);
      const alias = c && aliasDatajud(c.segmento, c.tribunal);
      if (!c || !alias) { semEndpoint++; await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]); continue; }
      try {
        const r = await getJson<any>(`${BASE}/api_publica_${alias}/_search`, {
          method: 'POST',
          headers: { Authorization: `APIKey ${KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query: { match: { numeroProcesso: c.digitos } }, size: 5 }),
        }, 2, 20_000);
        const hits = r?.hits?.hits ?? [];
        if (!hits.length) naoEncontrados++;
        const movs: Movimento[] = hits.flatMap((h: any) => h._source?.movimentos ?? []);
        for (const m of movs) {
          if (!m.dataHora || !m.nome) continue;
          const comp = (m.complementosTabelados ?? []).map(x => x.nome ?? x.descricao).filter(Boolean).join('; ');
          const h = createHash('sha1').update(`${p.id}|${m.dataHora}|${m.codigo}|${m.nome}|${comp}`).digest('hex');
          const ins = await q('insert into andamentos (processo_id, ocorrido_em, codigo, nome, complemento, hash) values ($1,$2,$3,$4,$5,$6) on conflict (hash) do nothing returning id',
            [p.id, m.dataHora, m.codigo ?? null, m.nome, comp || null, h]);
          novos += ins.length;
        }
        await q(`update processos p set datajud_consultado_em = now(),
                   ultimo_andamento_em = a.ocorrido_em, ultimo_andamento = a.nome || coalesce(' (' || a.complemento || ')', '')
                 from (select ocorrido_em, nome, complemento from andamentos where processo_id = $1 order by ocorrido_em desc limit 1) a
                 where p.id = $1 and (p.ultimo_andamento_em is null or a.ocorrido_em > p.ultimo_andamento_em)`, [p.id]);
        await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]);
        consultados++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Chave recusada já na primeira consulta: para tudo e alerta (não adianta tentar os outros).
        if (/HTTP (401|403)/.test(msg)) throw new Error(`O DataJud recusou a chave (${msg.slice(0, 120)})`);
        log('datajud', p.numero_cnj, msg); falhas++; ultimoErro = msg;
        // Marca como consultado mesmo com falha, para um processo problemático não travar a fila.
        await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]);
      }
      await pausa(250);
    }
    // Nenhuma consulta deu certo: o DataJud está fora ou mudou. Conta como falha para gerar o alerta.
    if (falhas && !consultados) throw new Error(`Todas as ${falhas} consultas ao DataJud falharam. Última: ${ultimoErro.slice(0, 200)}`);
    return { lote: ps.length, consultados, andamentosNovos: novos, naoEncontrados, semEndpoint, falhas, adiados };
  });
}
