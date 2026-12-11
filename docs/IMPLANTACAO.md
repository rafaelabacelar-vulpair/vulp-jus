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

## 1. Repositório no GitHub

1. Crie o repositório **privado** `vulp-jus`.
2. Descompacte o `vulp-jus.zip` (já tem o histórico) e suba:
   ```bash
   cd vulp-jus
   git remote add origin https://github.com/<sua-conta>/vulp-jus.git
   git push -u origin main
   ```

## 2. Projeto no Supabase

1. **New project**: nome `vulp-jus`, região **South America (São Paulo)**. Gere a senha do banco e guarde num cofre de senhas.
2. Anote o **Project ref** (o código em `https://<ref>.supabase.co`).
3. Em **Account > Access Tokens**, gere um token.
4. Em **Project Settings > Database > Connection string**, copie a do **Session pooler** (vamos chamar de `SUPABASE_DB_URL`).

## 3. Segredos no GitHub e deploy

1. Gere dois valores aleatórios (em qualquer terminal: `openssl rand -hex 32`): um para `ROBO_SEGREDO` e outro para `BACKUP_SENHA`.
2. No GitHub, em **Settings > Secrets and variables > Actions**:
   - **Secrets:** `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_DB_URL`, `ROBO_SEGREDO`, `BACKUP_SENHA`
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
5. **Authentication > Emails > Templates**: troque os modelos pelos do design da Vulp Air. Abra cada arquivo da pasta `supabase/templates/`, copie todo o conteúdo e cole no campo do modelo:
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

```bash
curl -X POST https://<ref>.supabase.co/functions/v1/robos \
  -H 'x-region: sa-east-1' -H 'x-robo-segredo: <ROBO_SEGREDO>' \
  -d '{"jobs":["diagnostico"]}'
```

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

Na sua máquina, com Node 22:

```bash
npm install
cp .env.example .env   # cole a SUPABASE_DB_URL
npm run importar -- --processos Processo_2.xlsx --custas Controle_de_Custas.xlsx --escritorios Escritorios_Parceiros.xlsx \
  --trabalhista "Bosisio, Macedo Soares & Advogados"
```

Esperado: 391 processos, 98 custas e 10 escritórios (os 9 da planilha mais o "Jurídico interno Vulp Air").
- Os trabalhistas (41) vão para o escritório do Dr. José. Confirme antes se é o Bosisio; se não for, troque o nome no comando.
- Os demais (350) ficam com o jurídico interno: o cível é da Stéfani.
- Os cerca de 5 processos do Fernando Lucena se ajustam depois, pela seleção em lote na tela de processos. Depois, rode os índices e o recálculo dos valores:

```bash
curl -X POST https://<ref>.supabase.co/functions/v1/robos -H 'x-region: sa-east-1' \
  -H 'x-robo-segredo: <ROBO_SEGREDO>' -d '{"jobs":["indices","valores"]}'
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
   ```bash
   curl … -d '{"jobs":["djen"]}'      # por nome e OAB
   curl … -d '{"jobs":["djen_carteira","ler"]}'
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
