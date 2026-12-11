// Layout dos e-mails no design system da Vulp Air.
// E-mail não aceita SVG nem fontes próprias em quase nenhum cliente, então as formas geométricas
// (lâmina azul-escuro com arco turquesa, bloco limão e pílula) são feitas com tabelas e border-radius,
// e a fonte cai de Aspekta para DM Sans e depois Arial. No Outlook os cantos ficam retos; o resto se mantém.
// Sem imagens: nada é bloqueado e o e-mail aparece igual com as imagens desligadas.

export const COR = {
  azulClaro: '#e6f8fa', turquesa: '#5adce8', azulEscuro: '#07384d', limao: '#dceb15',
  roxo: '#715ed0', rosa: '#e046ca', texto: '#07384d', suave: '#4a6370', linha: '#d5e9ee', perigo: '#b42318',
};
const FONTE = "Aspekta,'DM Sans',Arial,Helvetica,sans-serif";

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface Layout {
  titulo: string;            // título grande dentro da lâmina azul-escuro
  previa?: string;           // texto que aparece na lista da caixa de entrada
  etiqueta?: string;         // pílula acima do título (ex.: "Prazos", "Alerta do sistema")
  tom?: 'normal' | 'alerta'; // alerta troca o bloco limão pelo rosa
  corpo: string;             // HTML já escapado
  botao?: { texto: string; url: string };
  rodape?: string;
}

export function botao(texto: string, url: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px"><tr>
    <td style="background:${COR.turquesa};border-radius:999px">
      <a href="${esc(url)}" style="display:inline-block;padding:12px 26px;font:600 15px ${FONTE};color:${COR.azulEscuro};text-decoration:none;border-radius:999px">${esc(texto)}</a>
    </td></tr></table>`;
}

/** Tabela simples no estilo do sistema. `linhas` já devem vir escapadas. */
export function tabela(cab: string[], linhas: string[][]) {
  const th = cab.map(c => `<th align="left" style="padding:8px 10px;font:600 12px ${FONTE};color:${COR.suave};text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid ${COR.azulEscuro}">${esc(c)}</th>`).join('');
  const tr = linhas.map((l, i) => `<tr style="background:${i % 2 ? COR.azulClaro : '#ffffff'}">${l.map(c =>
    `<td valign="top" style="padding:9px 10px;font:14px/1.4 ${FONTE};color:${COR.texto};border-bottom:1px solid ${COR.linha}">${c}</td>`).join('')}</tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:6px 0 14px">${th ? `<tr>${th}</tr>` : ''}${tr}</table>`;
}

export const paragrafo = (html: string) => `<p style="margin:0 0 14px;font:15px/1.55 ${FONTE};color:${COR.texto}">${html}</p>`;
export const destaque = (html: string, tom: 'info' | 'alerta' = 'info') =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px"><tr>
    <td style="width:6px;background:${tom === 'alerta' ? COR.rosa : COR.turquesa};border-radius:6px 0 0 6px"></td>
    <td style="background:${COR.azulClaro};padding:12px 16px;border-radius:0 12px 12px 0;font:14px/1.5 ${FONTE};color:${COR.texto}">${html}</td>
  </tr></table>`;

export function layout(o: Layout) {
  const bloco = o.tom === 'alerta' ? COR.rosa : COR.limao;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(o.titulo)}</title>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600;700&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:${COR.azulClaro}">
${o.previa ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.previa)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COR.azulClaro}"><tr><td align="center" style="padding:28px 12px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">

    <!-- marca -->
    <tr><td style="padding:0 4px 14px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:26px;height:26px;background:${COR.azulEscuro};border-radius:0 26px 0 0"></td>
        <td style="width:8px"></td>
        <td style="font:700 18px ${FONTE};color:${COR.azulEscuro};letter-spacing:-.01em">Vulp Jus</td>
        <td style="padding-left:10px;font:13px ${FONTE};color:${COR.suave}">Jurídico Vulp Air</td>
      </tr></table>
    </td></tr>

    <!-- lâmina azul-escuro com o arco turquesa e o bloco limão -->
    <tr><td style="background:${COR.azulEscuro};border-radius:22px 22px 0 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td valign="top" style="padding:30px 0 30px 32px">
          ${o.etiqueta ? `<span style="display:inline-block;background:${COR.turquesa};color:${COR.azulEscuro};font:600 12px ${FONTE};padding:5px 12px;border-radius:999px;margin-bottom:14px">${esc(o.etiqueta)}</span><br>` : ''}
          <span style="font:700 26px/1.2 ${FONTE};color:#ffffff;letter-spacing:-.015em">${esc(o.titulo)}</span>
        </td>
        <td valign="top" align="right" width="132" style="width:132px;padding:0">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="width:32px;height:32px;background:${bloco};border-radius:0 0 0 10px"></td>
            <td style="width:100px;height:100px;background:${COR.turquesa};border-radius:0 22px 0 100px" rowspan="2"></td>
          </tr><tr><td style="height:68px"></td></tr></table>
        </td>
      </tr></table>
    </td></tr>

    <!-- conteúdo -->
    <tr><td style="background:#ffffff;padding:28px 32px 26px;border-radius:0 0 22px 22px">
      ${o.corpo}
      ${o.botao ? botao(o.botao.texto, o.botao.url) : ''}
    </td></tr>

    <!-- rodapé -->
    <tr><td style="padding:16px 8px 0;font:12px/1.5 ${FONTE};color:${COR.suave}">
      ${o.rodape ?? 'Mensagem automática do Vulp Jus, o sistema de acompanhamento do jurídico da Vulp Air.'}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
