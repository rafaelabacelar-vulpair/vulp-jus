# Vulp Jus

Controle do contencioso da Vulp Air: processos, publicações, prazos, contingência e provisão, cessões, custas, dívidas de clientes e comunicação com os escritórios terceirizados.

**Tudo roda no GitHub e no Supabase**, sem servidor próprio:

- **GitHub:** código, testes e deploy automático a cada merge na `main`
- **Supabase (São Paulo):** banco, login com Google, arquivos (guias e comprovantes), robôs como Edge Function e agendamento com `pg_cron`
- **Leitura das publicações:** Gemini Flash-Lite (barato), com Claude como alternativa e leitura por regras como reserva

Arquitetura em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md). Decisões em aberto em [`docs/DECISOES.md`](docs/DECISOES.md).

## Estrutura

```
supabase/
  migrations/                 esquema, RLS por papel, auditoria, agendamentos (pg_cron)
  functions/
    _shared/core/             regras puras e testadas: número CNJ, prazos, correção, contingência, POL-142
    _shared/leitura/          leitor de publicações: modelo pronto (instruções, schema, exemplos),
                              provedores (Gemini, Claude) e leitura por regras
    robos/                    Edge Function dos robôs: djen, ler, datajud, indices, valores, alertas, demandas
scripts/importar-planilhas.ts carga inicial (Astrea, custas, escritórios)
test/                         testes (vitest)
.github/workflows/            CI e deploy
```

## Colocando no ar

1. **Supabase:** criar o projeto na região **South America (São Paulo)**. Login por código no e-mail, com autenticador (ver docs/IMPLANTACAO.md).
2. **GitHub:** criar o repositório e configurar:
   - Secrets: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`
   - Variables: `SUPABASE_PROJECT_REF`
3. **Segredos dos robôs:** `supabase secrets set --env-file .env` (modelo em `.env.example`).
4. **Segredos do agendamento** (SQL Editor do Supabase):
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/robos', 'robos_url');
   select vault.create_secret('<mesmo valor de ROBO_SEGREDO>', 'robo_segredo');
   ```
5. **Merge na main:** o GitHub aplica as migrações e publica a função.
6. **Carga inicial** (uma vez, da sua máquina):
   ```bash
   npm install
   npm run importar -- --processos Processo_2.xlsx --custas Controle_de_Custas.xlsx --escritorios Escritorios_Parceiros.xlsx
   ```
7. **Primeiro teste:** confere a região e se DJEN, DataJud e Banco Central aceitam o acesso.
   ```bash
   curl -X POST https://<project-ref>.supabase.co/functions/v1/robos \
     -H 'x-region: sa-east-1' -H "x-robo-segredo: $ROBO_SEGREDO" -d '{"jobs":["diagnostico"]}'
   ```

## Robôs

| Job | O que faz | Quando (horário de SP) |
|---|---|---|
| `djen` | Busca comunicações por OAB e nome da parte; cria processos novos para revisão | 06:07 e 13:07, dias úteis |
| `ler` | Lê cada publicação nova: ato, providência, prazo, urgência | a cada 20 min, 06h às 20h |
| `datajud` | Andamentos, 40 processos por vez, dos mais antigos | a cada 30 min |
| `indices` + `valores` | Índices do Banco Central e recálculo dos valores; regra de remoto | 05:41 |
| `alertas` + `demandas` | Resumo de prazos por e-mail; envio de demandas aos escritórios | 07:37 (demandas também 14:37) |
| `diagnostico` | Testa região e acesso às fontes | manual |

Cada execução fica em `execucoes`; a view `v_robos` mostra a última de cada robô.

## Leitor de publicações

O modelo está em `supabase/functions/_shared/leitura/modelo.ts`: instruções, formato da resposta (JSON Schema) e seis exemplos. É o mesmo para qualquer provedor. Para ajustar, edite o arquivo e rode `npm test`: os exemplos também servem de teste.

Proteções:
- O Gemini responde no formato fixo (`responseJsonSchema`), e a resposta é saneada (tipos e limites).
- Se a IA falhar ou estiver sem chave, as regras leem a publicação e ela é marcada para conferência.
- Se o prazo sugerido divergir do prazo escrito no texto ("prazo de 15 dias"), a publicação é marcada para conferência.
- Nenhum prazo nasce sem confirmação de alguém do jurídico.

Troca de provedor sem mexer no código: `LEITOR_PROVEDOR=gemini | anthropic | regras`.

## Segurança

- **Quem entra:** só quem tem **convite**, inclusive quem tem e-mail @vulpair.com.br. O convite define o papel e vale 7 dias até o primeiro acesso. O gancho `hook_antes_criar_usuario` recusa qualquer e-mail sem convite. Externos (advogados, escritórios) podem usar qualquer e-mail. Todos entram com código enviado ao e-mail e autenticador.
- **Segundo fator obrigatório:** sem MFA por aplicativo autenticador (`aal2`), o usuário não vê nenhum dado. O perfil pode dispensar isso só por decisão de um admin.
- **Sessão:** expira em 12 horas, ou após 2 horas sem uso. O refresh token é rotativo, com detecção de reuso. A senha exige no mínimo 12 caracteres. Há limite de tentativas.
- **Permissões no banco (RLS):** a matriz `permissoes` por papel e recurso vale para qualquer cliente (app, API, SQL). A tela não é a barreira.
- **Escritórios:** não leem a tabela de processos. Usam a view `v_escritorio_processos`, só com os processos deles e sem valores, prognósticos, cessão ou anotações. Na demanda, só podem alterar a resposta. Custas e arquivos ficam separados por escritório no Storage.
- **Proteções:** ninguém altera o próprio papel; sempre resta um admin ativo; usuário desativado perde o acesso na hora; acordo fora da alçada não é aceito sem aprovação da diretoria.
- **Auditoria:** um gatilho grava o antes e o depois de cada alteração, com usuário e papel. Ninguém altera nem apaga esse registro.
- **Testes:** 26 verificações em `supabase/tests/seguranca.sql`, rodadas no CI a cada mudança.

No painel do Supabase, em produção:
- ativar o Google (Authentication > Providers);
- ativar o MFA por aplicativo;
- ativar o hook "Before User Created" apontando para `public.hook_antes_criar_usuario`;
- copiar os limites de sessão do `config.toml`.

## Papéis

Revistos em 16/12/2026: os processos passam a ser todos conduzidos por escritórios terceirizados, e o sistema vira o lugar de acompanhar e conversar.

| Papel | Vê | Altera |
|---|---|---|
| `admin` (Administrador) | tudo | tudo, inclusive Acessos e Configurações |
| `juridico` (Jurídico) | tudo | tudo, menos Acessos e Configurações; aprova acordo fora da alçada (POL-142) |
| `escritorio` (Escritório) | tudo dos processos atribuídos a ele e dos vinculados a eles, inclusive valores e prognóstico | tudo nesses processos, menos trocar o escritório responsável, aprovar acordo fora da alçada, fechar o mês e mexer em Acessos e Configurações |
| `leitura` (Visualizador) | tudo, inclusive auditoria | nada |

O banco garante cada regra (RLS e gatilhos, testados em `supabase/tests/seguranca.sql`); a tela só esconde o que o perfil não pode usar.

## Conversa por processo

Cada processo tem uma conversa em grupo entre o jurídico e as pessoas do escritório responsável (aba **Conversa** da ficha e tela **Conversas**).
Publicações, andamentos, prazos e custas podem ser mandados para a conversa com uma data de retorno: a cobrança fica em aberto até alguém marcar como resolvida.
O aviso de mensagem nova aparece no próprio sistema (contador no menu, sino, aviso na tela e no título da aba), sem e-mail. As demandas antigas foram levadas para as conversas.

## Custas e a planilha do financeiro

O status das custas vem da planilha **Controle de Custas** (Pendente → Lançado no Bimer → Pago), por um Apps Script na própria planilha. Ver [`docs/CUSTAS-PLANILHA.md`](docs/CUSTAS-PLANILHA.md).

A matriz fica na tabela `permissoes`, e um admin pode ajustá-la sem mexer no código.

O que o pedido original cobre e o que falta está em [`docs/PEDIDO.md`](docs/PEDIDO.md).

## Desenvolvimento

```bash
npm install && npm test          # 33 testes: regras, leitor e DJEN
psql "$DB" -f supabase/tests/seguranca.sql   # 25 testes de segurança
npm run typecheck                # TypeScript (Node) + deno check (Edge Function)
supabase start                   # Supabase local
supabase functions serve robos   # função local
```

## Alertas e e-mails

- Todo robô que falha manda um e-mail para `EMAIL_ADMIN` já na primeira falha, explicando o que fazer (ex.: a chave do DataJud foi trocada pelo CNJ). Repete no máximo uma vez por dia e avisa quando volta a funcionar (`_shared/falhas.ts`).
- O DataJud para na primeira consulta recusada (401/403), em vez de insistir no lote inteiro.
- Os e-mails seguem o design system da Vulp Air (`_shared/email-layout.ts`), feitos só com tabelas e cores, sem imagens. Os modelos do login ficam em `supabase/templates/` (`npm run templates`).
