# Arquitetura

```mermaid
flowchart LR
  GH[GitHub<br/>código, CI, deploy] -->|db push + functions deploy| SB
  subgraph SB[Supabase, região São Paulo]
    CRON[pg_cron] -->|pg_net, x-region sa-east-1| FN[Edge Function robos]
    FN <--> DB[(Postgres<br/>RLS + auditoria)]
    AUTH[Auth Google] --- DB
    ST[Storage<br/>guias e comprovantes] --- DB
  end
  FN -->|publicações| DJEN[DJEN]
  FN -->|andamentos| DJ[DataJud CNJ]
  FN -->|índices| BCB[Banco Central SGS]
  FN -->|leitura| IA[Gemini Flash-Lite]
  FN -->|alertas e demandas| MAIL[E-mail]
  WEB[App web] <-->|supabase-js + RLS| DB
```

## Por que assim

- **Sem servidor próprio.** O Supabase agenda (`pg_cron`), executa (Edge Function) e guarda (Postgres, Storage). O GitHub versiona e publica.
- **Execução em São Paulo.** O DJEN recusa acessos de fora do Brasil. O `pg_cron` chama a função com o cabeçalho `x-region: sa-east-1`, que fixa a execução em São Paulo. O job `diagnostico` confirma se o DJEN aceita esse IP. Se não aceitar, o plano B é um runner do GitHub Actions num computador da empresa, rodando a mesma função com Deno.
- **Lotes pequenos.** Edge Functions têm limite de tempo por chamada. Por isso o DataJud roda 40 processos a cada 30 minutos, e a leitura roda 25 publicações a cada 20 minutos.

## Princípios

1. **O banco é a fonte da verdade.** Planilhas e Astrea entram uma vez pela carga inicial.
2. **Robô sugere, pessoa confirma.** Nenhum prazo nasce sem confirmação. Enquanto a captura não for validada, o Astrea e o DJEN continuam sendo conferidos em paralelo.
3. **Regras num só lugar.** `supabase/functions/_shared/core`, com testes, usado pela função, pelos scripts e, depois, pelo app.
4. **Tudo auditado.** Trigger grava antes e depois de cada alteração em `auditoria`, com o usuário (POL-142, item 3.6).
5. **Segredos fora do código.** Ficam nos Secrets das Edge Functions, no Vault e nos Secrets do GitHub.

## Fluxo de uma publicação

1. `djen` busca por OAB e nome da Colortel/Vulp Air → `publicacoes` (sem duplicar, por hash).
2. Número fora da carteira → processo criado com `origem = 'publicacao'` e `a_revisar = true`.
3. `ler` → tipo de ato, providência, prazo, contagem, urgência. Marca `conferir` se a IA falhou ou divergiu do prazo escrito.
4. O jurídico confirma no app → `prazos`, com o vencimento de `calcularVencimento` (publicação no dia útil seguinte à disponibilização; contagem em dias úteis; feriados e recesso de 20/12 a 20/01).
5. `alertas` manda o resumo diário; `demandas` envia aos escritórios.

## Valores e contingência

- **Base:** condenação, se houver; senão valor da causa corrigido do Astrea (até 30/04/2026); senão valor da causa.
- **Correção:** índice mensal × meses cheios desde a data-base. Mês sem índice fica em `memoria_calculo.mesesSemIndice`.
- **Prognóstico:** manual prevalece. A regra de idade só preenche processos em que somos ré e que estão sem prognóstico.
- **Cessão à Cristina:** o crédito sai do "a recuperar" da Vulp Air; o risco (passivo e sucumbência) continua sendo da Vulp Air.
- **Fechamento mensal:** `fechamentos` congela os totais para o financeiro.

## Front

O protótipo publicado no Claude é a especificação das telas. A versão definitiva será um app web com login Google pelo Supabase Auth, lendo direto do banco com RLS.
