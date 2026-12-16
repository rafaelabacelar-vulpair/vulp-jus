// Envia o e-mail de convite para quem foi convidado e ainda não recebeu.
// Vale para qualquer e-mail (advogados externos, escritórios parceiros): o convite é o que libera a entrada.
import { env } from '../../_shared/env.ts';
import { q, execucao } from '../../_shared/db.ts';
import { enviarEmail } from '../../_shared/email.ts';
import { layout, paragrafo, destaque, esc } from '../../_shared/email-layout.ts';

const PAPEL: Record<string, string> = {
  escritorio: 'escritório parceiro', juridico: 'jurídico', leitura: 'visualização', admin: 'administração',
};

export async function enviarConvites() {
  return execucao('convites', async () => {
    const app = env('APP_URL');
    if (!app) throw new Error('Defina APP_URL nos segredos das Edge Functions: é o link que vai no convite');
    const cs = await q<any>(`select c.email, c.nome, c.papel, c.expira_em, e.nome escritorio
      from convites c left join escritorios e on e.id = c.escritorio_id
      where c.enviado_em is null and c.usado_em is null and c.expira_em > now()`);
    let enviados = 0;
    for (const c of cs) {
      const ate = new Date(c.expira_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      const onde = c.papel === 'escritorio' && c.escritorio
        ? `como integrante do escritório <b>${esc(c.escritorio)}</b>. Você vai acompanhar tudo dos processos que o jurídico da Vulp Air atribuir ao escritório (andamentos, publicações, prazos, custas e valores) e conversar com o jurídico na conversa de cada processo`
        : `com acesso de ${esc(PAPEL[c.papel] ?? c.papel)}`;
      await enviarEmail({
        para: [c.email],
        assunto: 'Convite para o Vulp Jus, do jurídico da Vulp Air',
        html: layout({
          etiqueta: 'Convite', titulo: 'Você foi convidado para o Vulp Jus',
          previa: 'O jurídico da Vulp Air liberou o seu acesso.',
          corpo: paragrafo(`Olá${c.nome ? ', ' + esc(String(c.nome).split(' ')[0]) : ''}.`)
            + paragrafo(`O jurídico da Vulp Air liberou o seu acesso ao Vulp Jus ${onde}.`)
            + destaque(`<b>Como entrar:</b><br>1. Clique no botão abaixo e informe este e-mail (<b>${esc(c.email)}</b>).<br>
                2. Você recebe um código por e-mail. Não tem senha.<br>
                3. No primeiro acesso, o sistema pede para cadastrar um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou similar).`)
            + paragrafo(`O convite vale até <b>${ate}</b>. Depois do primeiro acesso, ele não expira mais.`),
          botao: { texto: 'Entrar no Vulp Jus', url: app },
          rodape: 'Se você não esperava este convite, ignore este e-mail: sem o código, ninguém entra.',
        }),
      });
      await q('update convites set enviado_em = now() where email = $1', [c.email]);
      enviados++;
    }
    return { pendentes: cs.length, enviados };
  });
}
