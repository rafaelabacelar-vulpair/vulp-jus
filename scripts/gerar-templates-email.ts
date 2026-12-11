// Gera os modelos de e-mail do login (Supabase Auth) no design da Vulp Air, a partir do mesmo layout dos robôs.
// Uso: npm run templates   → escreve supabase/templates/*.html
// No projeto hospedado, cole cada arquivo em Authentication > Emails > Templates (ver docs/IMPLANTACAO.md).
import { writeFileSync } from 'node:fs';
import { layout, paragrafo, destaque, COR } from '../supabase/functions/_shared/email-layout.ts';

const codigo = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr>
  <td style="background:${COR.azulClaro};border:2px solid ${COR.turquesa};border-radius:16px;padding:16px 26px;font:700 30px 'DM Sans',Arial,sans-serif;letter-spacing:.32em;color:${COR.azulEscuro}">{{ .Token }}</td>
</tr></table>`;
const aviso = destaque('O código vale por 10 minutos e só funciona uma vez. Se não foi você quem pediu, ignore este e-mail: ninguém entra sem o código e o autenticador.');

const modelos: Record<string, string> = {
  'codigo-login.html': layout({
    etiqueta: 'Acesso', titulo: 'Seu código para entrar', previa: 'Use este código para entrar no Vulp Jus.',
    corpo: paragrafo('Use o código abaixo na tela de entrada do Vulp Jus:') + codigo + aviso,
  }),
  'codigo-primeiro-acesso.html': layout({
    etiqueta: 'Primeiro acesso', titulo: 'Bem-vindo ao Vulp Jus', previa: 'Seu código de primeiro acesso.',
    corpo: paragrafo('Você foi convidado para o Vulp Jus, o sistema de acompanhamento do jurídico da Vulp Air. Para confirmar o seu e-mail, use o código abaixo:') + codigo
      + paragrafo('Depois disso, o sistema vai pedir para você cadastrar um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou similar). É rápido e só acontece uma vez.') + aviso,
  }),
};
for (const [nome, html] of Object.entries(modelos)) writeFileSync(`supabase/templates/${nome}`, html);
console.log('ok:', Object.keys(modelos).join(', '));
