import { feriadosNacionais, type Calendario } from './core/index.ts';
import { q } from './db.ts';

/** Feriados nacionais calculados + feriados cadastrados (nacionais e do tribunal do processo). */
export async function calendario(tribunalSigla?: string | null): Promise<Calendario> {
  const ano = +hojeSP().slice(0, 4);
  const set = new Set([...feriadosNacionais(ano - 1), ...feriadosNacionais(ano), ...feriadosNacionais(ano + 1)]);
  const rows = await q<{ data: string }>("select data::text from feriados where abrangencia = 'nacional' or abrangencia = $1", [tribunalSigla ?? '']);
  rows.forEach(r => set.add(r.data));
  return { feriados: set };
}

export const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
