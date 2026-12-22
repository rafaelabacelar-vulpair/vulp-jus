import { env } from '../../_shared/env.ts';
// Andamentos pela API Pública do DataJud (CNJ).
// A chave é pública, mas o CNJ pode trocá-la: mantenha DATAJUD_API_KEY atualizada (datajud-wiki.cnj.jus.br/api-publica/acesso).
import { createHash } from 'node:crypto';
import { parseCnj, aliasDatajud } from '../../_shared/core/index.ts';
import { q, execucao, log } from '../../_shared/db.ts';
import { getJson } from '../../_shared/http.ts';

const BASE = env('DATAJUD_URL', 'https://api-publica.datajud.cnj.jus.br')!;
const KEY = env('DATAJUD_API_KEY');

interface Movimento { codigo?: number; nome?: string; dataHora?: string; complementosTabelados?: { nome?: string; descricao?: string }[] }

// O DataJud é lento (20 a 40 s por consulta, às vezes mais). Para caber no limite de ~150 s da Edge Function
// do plano gratuito, as consultas vão em paralelo (5 por vez), com até 45 s cada, e o robô não começa
// um grupo novo depois de 80 s. O que sobrar fica para a próxima rodada (a cada 30 min).
const ORCAMENTO_MS = Number(env('DATAJUD_ORCAMENTO_MS', '80000'));
const PARALELO = Number(env('DATAJUD_PARALELO', '5'));
const TIMEOUT_MS = Number(env('DATAJUD_TIMEOUT_MS', '45000'));

export async function atualizarDatajud(lote = Number(env('DATAJUD_LOTE', '15'))) {
  return execucao('datajud', async () => {
    if (!KEY) throw new Error('A chave DATAJUD_API_KEY não está definida nos segredos das Edge Functions');
    // Os mais antigos primeiro: cada execução avança pela carteira.
    const ps = await q<{ id: string; numero_cnj: string }>(
      'select id, numero_cnj from processos where not encerrado order by datajud_consultado_em nulls first limit $1', [lote]);
    const inicio = Date.now();
    let consultados = 0, novos = 0, semEndpoint = 0, naoEncontrados = 0, falhas = 0, adiados = 0;
    let ultimoErro = '';
    let chaveRecusada = '';

    const consultar = async (p: { id: string; numero_cnj: string }) => {
      const c = parseCnj(p.numero_cnj);
      const alias = c && aliasDatajud(c.segmento, c.tribunal);
      if (!c || !alias) { semEndpoint++; await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]); return; }
      try {
        const r = await getJson<any>(`${BASE}/api_publica_${alias}/_search`, {
          method: 'POST',
          headers: { Authorization: `APIKey ${KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query: { match: { numeroProcesso: c.digitos } }, size: 5 }),
        }, 1, TIMEOUT_MS);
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
        // Classe oficial do CNJ (ex.: Carta Precatória Cível): só preenche quando está vazia. Prefere o 1º grau.
        const classe = (hits.find((h: any) => /^(G1|JE)$/.test(h._source?.grau ?? '') && h._source?.classe?.nome) ?? hits.find((h: any) => h._source?.classe?.nome))?._source.classe.nome;
        if (classe) await q(`update processos set classe = $2 where id = $1 and coalesce(trim(classe), '') = ''`, [p.id, String(classe)]);
        // Para os indicadores: assuntos (TPU) e município do órgão julgador (UF)
        const src = hits[0]?._source;
        if (src) {
          const assuntos = (src.assuntos ?? []).flat(3).filter((x: any) => x?.nome).map((x: any) => ({ codigo: x.codigo ?? null, nome: String(x.nome) }));
          const ibge = Number(src.orgaoJulgador?.codigoMunicipioIBGE) || null;
          await q(`update processos set assuntos = coalesce($2::jsonb, assuntos), municipio_ibge = coalesce($3, municipio_ibge),
                     uf = coalesce(uf_ibge($3), uf) where id = $1`, [p.id, assuntos.length ? JSON.stringify(assuntos) : null, ibge]);
        }
        await q(`update processos p set datajud_consultado_em = now(),
                   ultimo_andamento_em = a.ocorrido_em, ultimo_andamento = a.nome || coalesce(' (' || a.complemento || ')', '')
                 from (select ocorrido_em, nome, complemento from andamentos where processo_id = $1 order by ocorrido_em desc limit 1) a
                 where p.id = $1 and (p.ultimo_andamento_em is null or a.ocorrido_em > p.ultimo_andamento_em)`, [p.id]);
        await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]);
        consultados++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/HTTP (401|403)/.test(msg)) { chaveRecusada = msg; return; }
        log('datajud', p.numero_cnj, msg); falhas++; ultimoErro = msg;
        // Marca como consultado mesmo com falha, para um processo problemático não travar a fila.
        await q('update processos set datajud_consultado_em = now() where id = $1', [p.id]);
      }
    };

    for (let i = 0; i < ps.length; i += PARALELO) {
      if (Date.now() - inicio > ORCAMENTO_MS || chaveRecusada) { adiados += ps.length - i; break; }
      await Promise.all(ps.slice(i, i + PARALELO).map(consultar));
    }
    // Chave recusada: para tudo e alerta.
    if (chaveRecusada) throw new Error(`O DataJud recusou a chave (${chaveRecusada.slice(0, 120)})`);
    // Nenhuma consulta deu certo: o DataJud está fora ou lento demais. Conta como falha para gerar o alerta.
    if (falhas && !consultados) throw new Error(`Todas as ${falhas} consultas ao DataJud falharam. Última: ${ultimoErro.slice(0, 200)}`);
    return { lote: ps.length, consultados, andamentosNovos: novos, naoEncontrados, semEndpoint, falhas, adiados, segundos: Math.round((Date.now() - inicio) / 1000) };
  });
}
