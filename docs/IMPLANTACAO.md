# Implantação do Vulp Jus, do zero

Para fazer com o que vocês já têm: **Supabase gratuito, GitHub, sem depender da TI**.
Tempo estimado: uma tarde de trabalho, mais duas semanas rodando em paralelo com o Astrea.

## Antes de começar

| Item | Quem providencia | Como |
|---|---|---|
| Conta no GitHub | Rafaela | github.com (a conta pessoal serve; depois dá para transferir para a Vulp Air) |
| Conta no Supabase, plano gratuito | Rafaela | supabase.com |
| Chave do Gemini | Rafaela | aistudio.google.com > Get API key |
| Chave pública do DataJud | qualquer pessoa | datajud-wiki.cnj.jus.br/api-publica/acesso |
| Conta no Brevo (e-mail), plano gratuito | Rafaela | brevo.com. Não precisa mexer em DNS: o remetente é confirmado clicando no link que chega na caixa dele |
| **CNPJs do grupo e a razão social de cada um** | Fernanda ou financeiro | lista abaixo |
| **OABs das advogadas internas e dos escritórios parceiros** | Fernanda | número e UF |

## Como o robô encontra as publicações

A API pública do DJEN (`GET https://comunicaapi.pje.jus.br/api/v1/comunicacao`, sem login) **não filtra por CNPJ**. Ela filtra por nome da parte, OAB, número do processo e período. Por isso o robô faz três buscas, que se completam:

| Busca | O que pega | Por que é preciso |
|---|---|---|
| **Razão social de cada CNPJ** (nome da parte) | Toda publicação em que uma empresa do grupo é parte, inclusive de processo que ainda não está na carteira | É a principal. Cobre todos os CNPJs, qualquer que seja o advogado |
| **OAB** das advogadas internas e dos escritórios | O que sai só em nome do advogado, com o nome da empresa grafado diferente | Os tribunais grafam o nome de jeitos diferentes; o robô também testa as variações da OAB (123456, 123456-O…) |
| **Número de cada processo da carteira**, em rodízio | Tudo dos processos que vocês já acompanham | Rede de segurança: a carteira inteira é revista todo dia útil |

O CNPJ é usado para conferir qual empresa do grupo é a parte, quando aparece no texto.

**Fica fora do DJEN:** citações e intimações **pessoais** da empresa chegam no **Domicílio Judicial Eletrônico** (pelo CNPJ), não no DJEN. Alguém com acesso ao Domicílio de cada CNPJ (preposto, via gov.br) precisa conferir lá todo dia. A integração automática com o Domicílio exige o certificado digital da empresa e fica para uma etapa futura.

> **Tudo pelo navegador.** Nenhum passo deste guia precisa de terminal, Node ou programa instalado: só o site do GitHub, o painel do Supabase e o do Brevo.

## 1. Repositório no GitHub

1. No GitHub, crie o repositório **privado** `vulp-jus`, vazio (sem README).
2. Para subir o código, há dois caminhos:
   - **Recomendado:** conecte o GitHub ao Claude (em claude.ai, Configurações > Conectores > GitHub) e peça para o Claude subir o código. Ele envia tudo com o histórico.
   - **Pelo site:** descompacte o `vulp-jus.zip`, abra o repositório e use **Add file > Upload files**, arrastando o *conteúdo* da pasta `vulp-jus`. Atenção: o Windows e o Mac escondem pastas que começam com ponto, e a `.github` (onde ficam os workflows) é uma delas. Confira se ela subiu. Se não subiu, crie cada arquivo em **Add file > Create new file**, digitando o caminho (ex.: `.github/workflows/deploy.yml`) e colando o conteúdo. O mesmo vale para `.gitignore` e `.env.example`.

## 2. Projeto no Supabase

1. **New project**: nome `vulp-jus`, região **South America (São Paulo)**. Gere a senha do banco e guarde num cofre de senhas.
2. Anote o **Project ref** (o código em `https://<ref>.supabase.co`).
3. Em **Account > Access Tokens**, gere um token.
4. Em **Project Settings > Database > Connection string**, copie a do **Session pooler** (vamos chamar de `SUPABASE_DB_URL`).

## 3. Segredos no GitHub e deploy

1. Gere dois valores aleatórios, um para `ROBO_SEGREDO` e outro para `BACKUP_SENHA`. No Supabase, abra o **SQL Editor** e rode duas vezes:
   ```sql
   select encode(extensions.gen_random_bytes(32), 'hex');
   ```
   Guarde os dois no cofre de senhas. A `BACKUP_SENHA` é a única forma de abrir os backups.
   Copie também, em **Project Settings > API Keys**, a chave **secret** (ou `service_role`): ela vai no segredo `SUPABASE_SERVICE_ROLE_KEY`, usado só pela carga inicial.
2. No GitHub, em **Settings > Secrets and variables > Actions**:
   - **Secrets:** `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ROBO_SEGREDO`, `BACKUP_SENHA`
   - **Variables:** `SUPABASE_PROJECT_REF`
3. Em **Actions**, rode **Deploy**. Ele cria as tabelas, as permissões e os agendamentos, e publica os robôs. Confira se ficou verde.

O workflow **Manutenção** passa a rodar sozinho todo dia. Ele resolve duas limitações do plano gratuito:
- chama os robôs diariamente, para o Supabase não pausar o projeto por falta de uso;
- faz um backup criptografado do banco aos domingos, guardado no GitHub por 90 dias.

## 4. E-mail (Brevo)

1. No Brevo, em **Senders**, cadastre o remetente (ex.: juridico@vulpair.com.br, ou o seu e-mail). A dona da caixa clica no link de confirmação.
2. Em **SMTP & API**, gere uma **API key** (para os robôs) e anote o **login e a chave SMTP** (para o login do sistema).

## 5. Login e segurança (painel do Supabase)

**Sem TI, o login é por código enviado ao e-mail**, mais o segundo fator. Só entra quem foi convidado, inclusive quem tem e-mail @vulpair.com.br. O convite já define o que cada pessoa pode ver e fazer.

1. **Authentication > SMTP Settings**: ative o SMTP próprio, com os dados do Brevo (`smtp-relay.brevo.com`, porta `587`, o login e a chave SMTP, e o remetente confirmado). Sem isso, o Supabase gratuito só envia o código para os membros da própria conta.
2. **Authentication > Providers > Email**: deixe ativo, com o login por código (OTP).
3. **Authentication > Multi-Factor**: ative o **TOTP** (aplicativo autenticador).
4. **Authentication > Hooks > Before User Created**: escolha Postgres e a função `public.hook_antes_criar_usuario`. É ela que barra quem não tem convite.
5. **Authentication > Emails > Templates**: troque os modelos pelos do design da Vulp Air. No GitHub, abra cada arquivo da pasta `supabase/templates/`, clique no botão de copiar (o ícone de duas folhas no canto do arquivo) e cole no campo do modelo:
   - **Magic Link**: arquivo `codigo-login.html`, assunto `Seu código de acesso ao Vulp Jus`;
   - **Confirm signup**: arquivo `codigo-primeiro-acesso.html`, assunto `Bem-vindo ao Vulp Jus: seu código de primeiro acesso`.
   Depois de salvar, peça um código para você mesma e confira se chegou com o visual certo.
6. Expiração da sessão: o limite de 12 horas e o logout por inatividade do painel são do plano pago. No gratuito, o token vale 1 hora e o app desconecta depois de 2 horas sem uso.

**Login com Google (opcional):** se você conseguir criar um projeto no Google Cloud com a sua conta da empresa, dá para ligar o login com Google:
- na tela de consentimento OAuth, escolha o tipo **Interno**;
- na credencial, use a URL de redirecionamento `https://<ref>.supabase.co/auth/v1/callback`;
- cole o Client ID e o Secret em **Providers > Google**.

Se o Google bloquear a criação do projeto, fique com o login por código, que é tão seguro quanto.

## 6. Segredos dos robôs

1. Em **Edge Functions > Secrets**, cadastre:
   ```
   ROBO_SEGREDO=<o mesmo do GitHub>
   LEITOR_PROVEDOR=gemini
   GEMINI_API_KEY=<chave do AI Studio>
   DATAJUD_API_KEY=<chave pública do CNJ>
   EMAIL_PROVEDOR=brevo
   BREVO_API_KEY=<API key do Brevo>
   EMAIL_REMETENTE=Jurídico Vulp Air <juridico@vulpair.com.br>
   EMAIL_JURIDICO=fernanda@vulpair.com.br,micaelly@vulpair.com.br
   EMAIL_ADMIN=<o seu e-mail>
   ```
   `EMAIL_ADMIN` recebe os alertas de robô com falha. Se um robô falhar (por exemplo, o CNJ trocar a chave do DataJud), chega um e-mail na primeira falha, com o passo a passo para corrigir. Enquanto continuar falhando, chega no máximo um por dia, e outro quando voltar a funcionar.
2. No **SQL Editor**, guarde no cofre o endereço e o segredo, que o agendador usa para chamar os robôs:
   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/robos', 'robos_url');
   select vault.create_secret('<o mesmo ROBO_SEGREDO>', 'robo_segredo');
   ```

## 7. Teste decisivo: o DJEN aceita o Supabase?

**Como rodar um robô na mão (vale para o guia todo):** no SQL Editor, chame o robô e, uns 30 segundos depois, leia a resposta.
```sql
select chamar_robos(array['diagnostico']);
```
```sql
select status_code, content from net._http_response order by id desc limit 1;
```
Se a resposta vier vazia, espere mais um pouco e rode a segunda linha de novo.

Esperado: `"regiao": "sa-east-1"` e `200` para djen, datajud e bcb.

**Se o DJEN responder 403**, o bloqueio pega também os servidores do Supabase. Plano B, ainda sem TI:
- deixar um computador da empresa ligado com um *runner* do GitHub Actions instalado (são 5 minutos, com o passo a passo do próprio GitHub);
- os robôs passam a rodar nele, com IP brasileiro.

## 8. Primeiro administrador

Como ninguém entra sem convite, nem você, o primeiro convite é feito direto no banco:

1. No SQL Editor, crie o seu convite como administradora (é a única vez em que isso é feito assim):
   ```sql
   insert into convites (email, nome, papel) values ('rafaela@vulpair.com.br', 'Rafaela', 'admin');
   ```
2. Abra o sistema, entre com o seu e-mail e cadastre o aplicativo autenticador.
3. Depois disso, os convites das demais pessoas saem pela tela **Acessos**. Até a tela existir, use o SQL Editor, com o papel de cada pessoa:
   ```sql
   insert into convites (email, nome, papel) values
     ('fernanda@vulpair.com.br', 'Fernanda Souza', 'juridico'),
     ('micaelly@vulpair.com.br', 'Micaelly Lopes', 'juridico'),
     ('rodrigo@vulpair.com.br', 'Rodrigo Santos', 'financeiro');
   ```
   Confira os e-mails certos de cada um antes de rodar.

## 9. Carga inicial

Tudo pelo navegador. As planilhas não vão para o GitHub: ficam no Supabase só até a importação, e depois são apagadas.

1. Renomeie as três planilhas exatamente assim: `processos.xlsx` (a exportação do Astrea), `custas.xlsx` (o controle de custas) e `escritorios.xlsx` (os escritórios parceiros).
2. No Supabase, em **Storage**, abra o bucket **carga** (o Deploy já criou) e suba os três arquivos.
3. No GitHub, em **Actions > Carga inicial > Run workflow**, rode com **Simulação** marcada. No resultado, confira a contagem.
4. Rode de novo com a **Simulação desmarcada**. Ele importa e apaga as planilhas do bucket.

Esperado: 391 processos, 98 custas e 10 escritórios (os 9 da planilha mais o "Jurídico interno Vulp Air").
- Os trabalhistas (41) vão para o escritório do Dr. José. Confirme antes se é o Bosisio; se não for, troque o nome no campo do workflow.
- Os demais (350) ficam com o jurídico interno: o cível é da Stéfani.
- Os cerca de 5 processos do Fernando Lucena se ajustam depois, pela seleção em lote na tela de processos.

Depois, no SQL Editor, rode os índices e o recálculo dos valores:
```sql
select chamar_robos(array['indices','valores']);
```

## 10. Cadastrar CNPJs e OABs e ligar a captura

1. Os dois CNPJs já vêm configurados, com as variações de grafia:
   - 42.183.442/0001-60: COLORTEL S A SISTEMAS ELETRONICOS
   - 42.287.193/0001-53: COLORTEL LOCACAO E ADMINISTRACAO DE BENS PROPRIOS LTDA

   Para conferir ou incluir outro CNPJ, use o SQL Editor:
   ```sql
   select valor from parametros where chave = 'monitorar_empresas';
   ```
2. Cadastre as OABs de quem atua nos processos (Stéfani, Fernando Lucena e Dr. José):
   ```sql
   update parametros set valor = '[
     {"numero":"123456","uf":"RJ","nome":"Advogada interna"},
     {"numero":"654321","uf":"SP","nome":"Escritório parceiro"}
   ]' where chave = 'monitorar_oabs';
   ```
3. Rode a primeira captura dos últimos 30 dias e compare com o que o protótipo do Rafael achou:
   ```sql
   select chamar_robos(array['djen']);                 -- por nome e OAB
   select chamar_robos(array['djen_carteira','ler']);  -- carteira e leitura
   ```
   ```sql
   select * from v_robos;
   select numero_cnj, empresa_cnpj, capturada_por, providencia, prazo_dias, conferir from publicacoes order by criado_em desc limit 30;
   ```
   Para buscar 30 dias na primeira vez, cadastre o segredo `DJEN_DIAS=30`, rode a captura e depois apague o segredo.
4. Os agendamentos já ficam ativos (`select * from cron.job;`):

   | Robô | Quando |
   |---|---|
   | Por nome e OAB | 06:07 e 13:07 |
   | Carteira em rodízio | a cada 30 min, das 07h às 19h |
   | Leitura | a cada 20 min |
   | DataJud | a cada 30 min |
   | Índices | 05:41 |
   | Alertas | 07:37 |
   | Convites | a cada 10 min, só quando há convite pendente |

## 10b. App web (a tela do sistema)

O app fica na pasta `app/` (três arquivos, sem build) e é publicado de graça no **Cloudflare Pages**, ligado ao GitHub: cada commit atualiza o site sozinho.

1. Em `app/config.js`, troque `COLE_AQUI_A_PUBLISHABLE_KEY` pela chave **publishable** do Supabase (Project Settings > API Keys). Essa chave é pública por natureza; a proteção é o login e as regras do banco. Nunca use a secret aqui.
2. Crie uma conta grátis em **dash.cloudflare.com** e vá em **Workers & Pages > Create > Pages > Connect to Git**. Autorize o GitHub só para o repositório `vulp-jus`.
3. Configure: nome `vulp-jus`, branch `main`, **Framework preset: None**, **Build command: vazio**, **Build output directory: `app`**. Clique em **Save and Deploy**.
4. O endereço fica `https://vulp-jus.pages.dev` (ou parecido). Com ele:
   - Supabase > **Authentication > URL Configuration**: Site URL = o endereço; em Redirect URLs, adicione o mesmo endereço.
   - Supabase > **Edge Functions > Secrets**: `APP_URL` = o endereço (é o link que vai nos convites).
5. Abra o endereço, entre com o seu e-mail, o código e cadastre o autenticador.

## 11. Advogados e escritórios externos

Os externos entram do mesmo jeito que os internos: por **convite**. Vale qualquer e-mail: o do escritório, gmail, outlook etc. Sem convite, o sistema recusa o e-mail na entrada.

1. Cadastre o segredo `APP_URL` (o endereço do sistema), que vai como link no convite.
2. Convide cada pessoa, na tela Escritórios > Pessoas ou pelo SQL Editor:
   ```sql
   -- advogado de escritório parceiro: vê só os processos atribuídos ao escritório dele
   insert into convites (email, nome, papel, escritorio_id)
   values ('jose@escritorio.com.br', 'José Luiz', 'escritorio',
           (select id from escritorios where nome = 'Bosisio, Macedo Soares & Advogados'));

   -- advogado externo que trabalha como parte do jurídico (vê toda a carteira)
   insert into convites (email, nome, papel) values ('advogada@gmail.com', 'Nome', 'juridico');
   ```
3. Em até 10 minutos chega o e-mail de convite, no visual da Vulp, explicando como entrar. A pessoa informa o e-mail, recebe um código e cadastra o autenticador. O autenticador é obrigatório para todos, internos e externos.
4. O convite vale 7 dias. Depois do primeiro acesso, não expira mais. Para tirar o acesso de alguém: `update perfis set ativo = false where email = '...';`. O efeito é imediato.

Para o Fernando Lucena, crie um escritório com o nome dele em Escritórios, atribua os cerca de 5 processos dele e convide-o com o papel `escritorio`.

## 12. Paralelo e virada

1. **Duas semanas em paralelo:** todo dia, compare com o Astrea e o DJEN. Confira também o Domicílio Judicial Eletrônico de cada CNPJ.
2. Desligue o Astrea quando passar **dez dias úteis seguidos sem nenhuma publicação perdida**.
3. Feche o primeiro mês pelo sistema e compare com a planilha do financeiro.

## Limites do plano gratuito

| Limite | Efeito | O que fizemos |
|---|---|---|
| Pausa após 1 semana sem uso | Sistema fora do ar até reativar | Workflow diário de manutenção |
| Sem backup automático | Risco de perda de dados | Backup semanal criptografado no GitHub (90 dias) |
| Sessão sem limite de tempo no painel | Login fica aberto mais tempo | Token de 1 hora e logout por inatividade no app |
| Banco de 500 MB | Folga grande: a carteira inteira ocupa poucos MB | Nada |

Quando o sistema virar o oficial, vale pedir o plano Pro (US$ 25/mês) pelos backups diários e o controle de sessão.

## Manutenção

- **Mudanças:** sempre por pull request. A CI roda 33 testes de regras e 24 de segurança.
- **Saúde dos robôs:** `select * from v_robos;`
- **Chave do DataJud:** o CNJ troca de tempos em tempos. Atualize `DATAJUD_API_KEY` quando o robô `datajud` começar a falhar.
- **Restaurar um backup:** baixe o artefato no GitHub e rode `gpg -d vulp-jus.dump.gpg > vulp-jus.dump` e `pg_restore -d "$SUPABASE_DB_URL" --clean vulp-jus.dump`.

## Google Chat (notificações de prazos no espaço do jurídico)

1. No Google Chat pelo navegador, abra o espaço > menu ao lado do nome > Apps e integrações > Adicionar webhooks. Nome: Vulp Jus. Salvar.
2. No webhook criado, Mais > Copiar link. Não envie esse link por chat ou e-mail: quem tem o link posta no espaço.
3. Supabase > Edge Functions > Secrets > Add new secret: nome `GCHAT_WEBHOOK_URL`, valor = o link copiado.

O que vai para o espaço:
- 07h37, dias úteis: resumo dos prazos dos próximos 5 dias úteis e publicações a revisar (mesmo conteúdo do e-mail).
- Na leitura das publicações (a cada 20 min): publicações marcadas como urgentes (citação, liminar, penhora, audiência).
- 14h37, dias úteis: lembrete dos prazos que vencem hoje ou já venceram e seguem abertos (robô `chat_prazos`).

Sem o segredo, nada é enviado ao Chat. Se a opção "Adicionar webhooks" não aparecer, o administrador do Google Workspace precisa liberar webhooks de entrada.
Teste manual: `select chamar_robos(array['chat_prazos']);`

## Domicílio Judicial Eletrônico

Credencial: Domicílio > Gestão de clientes (gestao-clientes.pdpj.jus.br) > Credenciais > linha Produção do DJE. Segredos nas Edge Functions:
`DOMICILIO_CLIENT_ID`, `DOMICILIO_CLIENT_SECRET` (Colortel S A, 42.183.442/0001-60) e, se houver, `DOMICILIO_CLIENT_ID_2`, `DOMICILIO_CLIENT_SECRET_2` (Colortel Locação).

O robô `domicilio` só lê a lista de comunicações (GET /api/v1/eu e GET /api/v1/comunicacoes). Ele nunca abre o inteiro teor (PUT /api/v1/processos/{p}/comunicacoes/{c}), que registra ciência; o código recusa qualquer outra chamada.
As comunicações novas entram na caixa de Publicações (fonte Domicílio, citações como urgentes) e geram e-mail ao jurídico e mensagem no Google Chat.

Horários: dias úteis de hora em hora, 07h23 a 19h23; sábado e domingo às 09h23.
Teste seguro (não grava nada): `select chamar_robos(array['domicilio_teste']);`
Endereços (se o CNJ mudar): segredos opcionais `DOMICILIO_API_URL` e `DOMICILIO_TOKEN_URL`.

## Histórico de acordos (recuperação de crédito)

A planilha "Recuperação de crédito judicial" do jurídico (Google Sheets, uma aba por ano) entra pela tela **Dívidas e acordos > Importar planilha de acordos**.

1. No Google Sheets: **Arquivo > Fazer download > Microsoft Excel (.xlsx)**.
2. No Vulp Jus: **Dívidas e acordos > Importar planilha de acordos** e escolha o arquivo.
3. A prévia lista cada acordo com forma, parcelas pagas, total recebido e situação. A planilha não tem número de processo: confira o processo sugerido (pelo CNPJ/CPF ou pelo nome da parte contrária) ou escolha **Informar o número…**. Acordo sem processo fica de fora.
4. Clique em **Importar**.

O que o sistema faz:

- Cada mês com valor vira uma parcela paga, no dia de vencimento do acordo (dia 1 quando a planilha não traz o dia).
- Nos parcelados que ainda não acabaram, as parcelas até o "Venc. Ultima parcela" entram a vencer, com o valor da última paga.
- Toda parcela paga (da planilha ou marcada na tela) vira um recebimento e entra no indicador de valor recuperado.
- Acordo cumprido encerra o processo. Ele continua no sistema, com o histórico, mas sai da provisão e das consultas por número.
- Reimportar a planilha atualiza os mesmos acordos e mantém o processo escolhido antes. Parcela marcada como paga na tela continua paga.

