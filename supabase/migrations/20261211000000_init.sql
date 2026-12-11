-- Vulp Jus: esquema inicial
-- Supabase (Postgres 15+), região sa-east-1 (São Paulo)

create extension if not exists pgcrypto;

-- ---------- tipos ----------
create type polo as enum ('ativo', 'passivo', 'revisar');
create type titular_credito as enum ('vulp', 'cristina');
create type prognostico as enum ('provavel', 'possivel', 'remoto');
create type status_publicacao as enum ('revisar', 'confirmada', 'sem_prazo', 'descartada');
create type status_prazo as enum ('aberto', 'cumprido', 'cancelado');
create type status_demanda as enum ('aberta', 'respondida', 'concluida', 'cancelada');
create type status_custa as enum ('solicitada', 'a_pagar', 'paga', 'a_reembolsar', 'cancelada');

-- ======================================================================
-- ACESSO: papéis, permissões, perfis e convites
-- ======================================================================
create table papeis (
  papel text primary key,
  nome text not null,
  descricao text not null,
  externo boolean not null default false     -- papéis de fora da empresa (escritórios)
);
insert into papeis values
  ('admin',      'Administrador', 'Gerencia usuários, convites e parâmetros. Vê tudo.', false),
  ('juridico',   'Jurídico',      'Opera o contencioso: processos, prazos, publicações, demandas, acordos, custas.', false),
  ('diretoria',  'Diretoria',     'Vê tudo e aprova acordos fora da alçada da POL-142.', false),
  ('financeiro', 'Financeiro',    'Vê tudo; registra dívidas de clientes, pagamentos de custas e fechamentos.', false),
  ('leitura',    'Consulta',      'Somente leitura. Papel inicial de quem entra com e-mail da empresa.', false),
  ('escritorio', 'Escritório',    'Escritório terceirizado: vê só os processos atribuídos a ele, responde demandas e lança custas.', true);

-- Matriz de permissões dos papéis internos. Escritórios têm regras próprias (abaixo).
create table permissoes (
  papel text not null references papeis(papel) on delete cascade,
  recurso text not null,
  acao text not null check (acao in ('ler', 'escrever')),
  primary key (papel, recurso, acao)
);
do $$
declare
  todos text[] := array['processos','andamentos','publicacoes','prazos','demandas','mensagens','custas','acordos','acordo_parcelas',
                        'dividas','indices_mensais','feriados','parametros','fechamentos','escritorios','execucoes','auditoria'];
  r text;
begin
  -- leitura: todos os papéis internos leem tudo (auditoria só admin, jurídico, diretoria e financeiro)
  foreach r in array todos loop
    insert into permissoes select p, r, 'ler' from unnest(array['admin','juridico','diretoria','financeiro','leitura']) p
      where not (r = 'auditoria' and p = 'leitura');
  end loop;
  -- escrita
  foreach r in array array['processos','andamentos','publicacoes','prazos','demandas','mensagens','custas','acordos','acordo_parcelas','dividas','escritorios','feriados'] loop
    insert into permissoes values ('juridico', r, 'escrever'), ('admin', r, 'escrever');
  end loop;
  insert into permissoes values
    ('admin','parametros','escrever'), ('admin','indices_mensais','escrever'),
    ('juridico','indices_mensais','escrever'), ('juridico','fechamentos','escrever'),
    ('diretoria','acordos','escrever'), ('diretoria','mensagens','escrever'),
    ('financeiro','dividas','escrever'), ('financeiro','acordo_parcelas','escrever'), ('financeiro','custas','escrever'),
    ('financeiro','fechamentos','escrever'), ('financeiro','indices_mensais','escrever');
end $$;

create table escritorios (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  tipo text not null default 'Escritório de advocacia',
  contato text, emails text[] not null default '{}', telefones text,
  atuacao text, local text, site text,
  inicio_parceria date, possui_nda boolean not null default false, ativo boolean not null default true,
  pasta_drive text,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);

create table perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  email text not null unique,
  papel text not null default 'leitura' references papeis(papel),
  escritorio_id uuid references escritorios(id),
  ativo boolean not null default true,
  mfa_obrigatorio boolean not null default true,   -- exige segundo fator (aal2) para acessar dados
  ultimo_acesso timestamptz,
  criado_em timestamptz not null default now(),
  check (papel <> 'escritorio' or escritorio_id is not null)
);

-- Convites: única forma de alguém de fora do domínio da empresa entrar, e forma de já entrar com o papel certo.
-- Convites: a ÚNICA forma de entrar. Vale para todos, inclusive quem tem e-mail @vulpair.com.br, e para
-- advogados e escritórios externos com qualquer e-mail (gmail, domínio do escritório etc.).
-- O convite já define o papel. O robô "convites" manda o e-mail de convite.
create table convites (
  email text primary key check (email = lower(email)),
  nome text,
  enviado_em timestamptz,
  papel text not null references papeis(papel),
  escritorio_id uuid references escritorios(id),
  expira_em timestamptz not null default now() + interval '7 days',
  criado_por uuid,
  usado_em timestamptz,
  criado_em timestamptz not null default now(),
  check (papel <> 'escritorio' or escritorio_id is not null)
);

-- Domínios que entram sem convite (como "leitura"). Começa VAZIO de propósito: ter e-mail da Vulp Air
-- não basta para entrar. Só preencha se um dia quiser liberar um domínio inteiro.
create table dominios_permitidos (dominio text primary key);

-- ======================================================================
-- PROCESSOS
-- ======================================================================
create table processos (
  id uuid primary key default gen_random_uuid(),
  numero_cnj text not null,                      -- 0000000-00.0000.0.00.0000
  incidente text not null default '',            -- '' = principal; o Astrea às vezes repete o número para embargos/execução
  numero_digitos text generated always as (regexp_replace(numero_cnj, '\D', '', 'g')) stored,
  segmento smallint, tribunal smallint,          -- J e TR do número CNJ
  tribunal_sigla text,                           -- TJRJ, TRT1...
  ano_distribuicao smallint,
  parte_contraria text,
  documento_parte text,                          -- CNPJ/CPF quando houver
  papel_origem text,                             -- como veio do Astrea (Autor, Exequente...)
  polo polo not null default 'revisar',
  titular titular_credito not null default 'vulp',  -- quem recebe se ganhar; o risco é sempre da Vulp Air
  acao text, classe text, vara text, foro text, url_tribunal text,
  distribuido_em date, fase text, resultado text,
  escritorio_id uuid references escritorios(id),
  -- valores
  indice text, juros_am numeric(6,4) not null default 0, multa_pct numeric(6,3) not null default 0,
  valor_original numeric(16,2), valor_envolvido numeric(16,2),
  valor_causa numeric(16,2), valor_causa_corrigido numeric(16,2),
  valor_debito_multa numeric(16,2),              -- "Provisão" do Astrea (débito + multa)
  valor_condenacao numeric(16,2),
  data_base date, data_base_condenacao date,
  valor_atualizado numeric(16,2), memoria_calculo jsonb, valor_atualizado_em timestamptz,
  -- contingência
  prognostico prognostico,                       -- só para polo passivo
  prognostico_por_regra boolean not null default false,
  chance_recuperacao prognostico,                -- só para polo ativo
  faixa_pol142 smallint check (faixa_pol142 between 1 and 5),
  classificacao_origem text,
  -- acompanhamento
  origem text not null default 'astrea',
  a_revisar boolean not null default false,
  encerrado boolean not null default false,
  segredo_justica boolean not null default false,
  empresa_cnpj text,                             -- qual CNPJ do grupo é parte
  ultimo_andamento_em timestamptz, ultimo_andamento text,
  datajud_consultado_em timestamptz,
  djen_consultado_em timestamptz,
  nota text,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);
create unique index processos_numero on processos (numero_cnj, incidente);
create index on processos (numero_digitos);
create index on processos (polo, prognostico);
create index on processos (escritorio_id);

create table andamentos (
  id bigint generated always as identity primary key,
  processo_id uuid not null references processos(id) on delete cascade,
  ocorrido_em timestamptz not null,
  codigo integer, nome text not null, complemento text,
  fonte text not null default 'datajud',
  hash text not null unique,
  criado_em timestamptz not null default now()
);
create index on andamentos (processo_id, ocorrido_em desc);

create table publicacoes (
  id uuid primary key default gen_random_uuid(),
  fonte text not null default 'djen',
  id_externo text, hash text not null unique,
  processo_id uuid references processos(id),
  numero_cnj text, tribunal_sigla text, orgao text,
  disponibilizada_em date not null,
  meio text, tipo_comunicacao text, destinatarios text,
  empresa_cnpj text, capturada_por text, link text,
  texto text not null,
  tipo_ato text, providencia text, prazo_dias smallint, contagem text check (contagem in ('uteis','corridos')),
  urgente boolean not null default false, resumo text,
  modelo text, lida_em timestamptz,
  status status_publicacao not null default 'revisar',
  revisada_por uuid references perfis(id), revisada_em timestamptz,
  criado_em timestamptz not null default now()
);
create unique index on publicacoes (fonte, id_externo) where id_externo is not null;
create index on publicacoes (status, disponibilizada_em desc);

create table prazos (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references processos(id) on delete cascade,
  publicacao_id uuid references publicacoes(id),
  descricao text not null,
  disponibilizada_em date, publicada_em date, dias smallint, contagem text not null default 'uteis',
  vencimento date not null,
  status status_prazo not null default 'aberto',
  escritorio_id uuid references escritorios(id),
  responsavel_id uuid references perfis(id),
  cumprido_em timestamptz, cumprido_por uuid references perfis(id),
  alertado_em timestamptz,
  criado_por uuid references perfis(id), criado_em timestamptz not null default now()
);
create index on prazos (status, vencimento);

-- ======================================================================
-- COMUNICAÇÃO COM TERCEIROS
-- ======================================================================
create table demandas (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references processos(id) on delete cascade,
  escritorio_id uuid not null references escritorios(id),
  assunto text not null, mensagem text not null,
  responder_ate date,
  status status_demanda not null default 'aberta',
  enviada_em timestamptz, resposta text, respondida_em timestamptz, respondida_por uuid references perfis(id),
  criado_por uuid references perfis(id), criado_em timestamptz not null default now()
);

-- Conversa dentro do sistema, por demanda (jurídico <-> escritório), com anexos no Storage
create table mensagens (
  id uuid primary key default gen_random_uuid(),
  demanda_id uuid not null references demandas(id) on delete cascade,
  autor_id uuid not null default auth.uid() references perfis(id),
  texto text not null check (length(texto) between 1 and 10000),
  anexo_path text,
  criado_em timestamptz not null default now()
);
create index on mensagens (demanda_id, criado_em);

create table custas (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid references processos(id),
  numero_cnj text, parte text, descricao text not null,
  valor numeric(14,2) not null check (valor >= 0),
  prazo_fatal date,
  status status_custa not null default 'solicitada',
  guia_path text, comprovante_path text,
  pago_em date,
  solicitado_por uuid references perfis(id), escritorio_id uuid references escritorios(id),
  origem text not null default 'sistema',
  criado_em timestamptz not null default now()
);
create index on custas (status, prazo_fatal);

-- ======================================================================
-- ACORDOS E DÍVIDAS DE CLIENTES
-- ======================================================================
create table acordos (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references processos(id) on delete cascade,
  faixa smallint not null check (faixa between 1 and 5),
  valor_base numeric(16,2) not null, desconto_pct numeric(5,2) not null,
  parcelas smallint not null default 1, valor_total numeric(16,2) not null,
  fora_da_alcada boolean not null,
  status text not null default 'proposta' check (status in ('proposta','aprovada_diretoria','aceita','recusada','cumprida','descumprida')),
  aprovado_por uuid references perfis(id), aprovado_em timestamptz,
  criado_por uuid references perfis(id), criado_em timestamptz not null default now()
);
-- Fora da alçada só vira "aceita" depois da aprovação da diretoria (POL-142, item 3.7)
create or replace function acordos_alcada() returns trigger language plpgsql as $$
begin
  if new.fora_da_alcada and new.status in ('aceita','cumprida') and new.aprovado_por is null then
    raise exception 'Acordo fora da alçada precisa de aprovação da diretoria (POL-142, 3.7)';
  end if;
  return new;
end $$;
create trigger t_acordos_alcada before insert or update on acordos for each row execute function acordos_alcada();

create table acordo_parcelas (
  id uuid primary key default gen_random_uuid(),
  acordo_id uuid not null references acordos(id) on delete cascade,
  numero smallint not null, vencimento date not null, valor numeric(16,2) not null,
  pago_em date, valor_pago numeric(16,2),
  unique (acordo_id, numero)
);

-- Dívidas dos clientes (vêm do financeiro). A correção segue a regra do contrato ou da sentença.
create table dividas (
  id uuid primary key default gen_random_uuid(),
  cliente text not null, documento text, contrato text,
  processo_id uuid references processos(id),
  valor_original numeric(16,2) not null,
  data_base date not null,                       -- vencimento ou data da sentença
  regra_origem text not null default 'contrato' check (regra_origem in ('contrato','sentenca','a_definir')),
  indice text, juros_am numeric(6,4) not null default 0, multa_pct numeric(6,3) not null default 0,
  valor_atualizado numeric(16,2), memoria_calculo jsonb, valor_atualizado_em timestamptz,
  situacao text not null default 'em_aberto' check (situacao in ('em_aberto','em_acordo','quitada','baixada')),
  origem text not null default 'financeiro',
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);

-- ======================================================================
-- PARÂMETROS, ÍNDICES, FECHAMENTOS, OPERAÇÃO
-- ======================================================================
create table indices_mensais (
  indice text not null, mes date not null, variacao_pct numeric(10,6) not null,
  fonte text not null default 'bcb_sgs', atualizado_em timestamptz not null default now(),
  primary key (indice, mes)
);

create table feriados (
  data date not null, abrangencia text not null default 'nacional', descricao text,
  primary key (data, abrangencia)
);

create table parametros (chave text primary key, valor jsonb not null, atualizado_em timestamptz not null default now());
insert into parametros (chave, valor) values
  ('remoto_anos', '5'),
  ('remoto_ano_limite_entra', 'false'),
  ('honorarios_sucumbencia_pct', '10'),
  -- Advogados internos e dos escritórios parceiros: [{"numero":"123456","uf":"RJ","nome":"Fulana"}]
  ('monitorar_oabs', '[]'),
  -- Um item por CNPJ do grupo: [{"cnpj":"00.000.000/0001-00","razao_social":"COLORTEL S/A SISTEMAS ELETRÔNICOS","nomes":["VULP AIR"]}]
  ('monitorar_empresas', '[
     {"cnpj":"42.183.442/0001-60","razao_social":"COLORTEL S A SISTEMAS ELETRONICOS","nomes":["COLORTEL S/A SISTEMAS ELETRÔNICOS","COLORTEL SA SISTEMAS ELETRONICOS","COLORTEL S.A. SISTEMAS ELETRONICOS"]},
     {"cnpj":"42.287.193/0001-53","razao_social":"COLORTEL LOCACAO E ADMINISTRACAO DE BENS PROPRIOS LTDA","nomes":["COLORTEL LOCAÇÃO E ADMINISTRAÇÃO DE BENS PRÓPRIOS LTDA","COLORTEL LOCACAO E ADMINISTRACAO DE BENS PROPRIOS"]}
   ]');

create table fechamentos (
  mes date primary key,
  provavel numeric(16,2), possivel numeric(16,2), remoto numeric(16,2), sem_prognostico numeric(16,2),
  a_recuperar_vulp numeric(16,2), a_recuperar_cristina numeric(16,2), risco_sucumbencia numeric(16,2),
  detalhes jsonb, fechado_por uuid references perfis(id), fechado_em timestamptz not null default now()
);

create table execucoes (
  id bigint generated always as identity primary key,
  job text not null, iniciado_em timestamptz not null default now(), terminado_em timestamptz,
  status text not null default 'rodando', resumo jsonb
);
create index on execucoes (job, iniciado_em desc);

create table auditoria (
  id bigint generated always as identity primary key,
  tabela text not null, registro_id text not null, acao text not null,
  antes jsonb, depois jsonb,
  usuario_id uuid, papel text, em timestamptz not null default now()
);
create index on auditoria (tabela, registro_id);
create index on auditoria (em desc);

-- ======================================================================
-- FUNÇÕES DE ACESSO
-- ======================================================================
-- Perfil do usuário logado, só se estiver ativo.
create or replace function papel_atual() returns text
language sql stable security definer set search_path = public as $$
  select papel from perfis where id = auth.uid() and ativo
$$;

create or replace function escritorio_atual() returns uuid
language sql stable security definer set search_path = public as $$
  select escritorio_id from perfis where id = auth.uid() and ativo and papel = 'escritorio'
$$;

-- Sessão válida: perfil ativo e, se exigido, autenticada com segundo fator (aal2).
create or replace function sessao_valida() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from perfis
    where id = auth.uid() and ativo
      and (not mfa_obrigatorio or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  )
$$;

-- Permissão de papel interno sobre um recurso.
create or replace function pode(recurso text, acao text) returns boolean
language sql stable security definer set search_path = public as $$
  select sessao_valida() and exists (
    select 1 from permissoes p join perfis u on u.papel = p.papel
    where u.id = auth.uid() and p.recurso = pode.recurso and p.acao = pode.acao
  )
$$;

create or replace function e_escritorio() returns boolean
language sql stable security definer set search_path = public as $$
  select sessao_valida() and escritorio_atual() is not null
$$;

-- Chamada pelo app a cada login, para o painel de acessos.
create or replace function registrar_acesso() returns void
language sql security definer set search_path = public as $$
  update perfis set ultimo_acesso = now() where id = auth.uid() and ativo
$$;

-- ======================================================================
-- CADASTRO DE USUÁRIOS
-- ======================================================================
-- Auth hook "before user created": só entra quem é do domínio da empresa ou tem convite válido.
create or replace function hook_antes_criar_usuario(event jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(coalesce(event -> 'user' ->> 'email', ''));
begin
  if v_email = '' then
    return jsonb_build_object('error', jsonb_build_object('message', 'E-mail obrigatório.', 'http_code', 403));
  end if;
  if exists (select 1 from dominios_permitidos where dominio = split_part(v_email, '@', 2))
     or exists (select 1 from convites c where c.email = v_email and c.usado_em is null and c.expira_em > now()) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('message', 'Acesso restrito. Peça um convite ao jurídico da Vulp Air.', 'http_code', 403));
end $$;

-- Cria o perfil no primeiro login: com o papel do convite ou, para o domínio da empresa, como "leitura".
create or replace function novo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare c convites;
begin
  select * into c from convites where email = lower(new.email) and usado_em is null and expira_em > now();
  if found then
    insert into perfis (id, nome, email, papel, escritorio_id)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)), lower(new.email), c.papel, c.escritorio_id)
    on conflict (id) do nothing;
    update convites set usado_em = now() where email = c.email;
  elsif exists (select 1 from dominios_permitidos where dominio = split_part(lower(new.email), '@', 2)) then
    insert into perfis (id, nome, email, papel)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)), lower(new.email), 'leitura')
    on conflict (id) do nothing;
  end if;
  return new;
end $$;
create trigger t_novo_usuario after insert on auth.users for each row execute function novo_usuario();

-- Ninguém altera o próprio papel; só admin altera perfis, e o último admin não pode ser removido.
create or replace function proteger_perfis() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if;  -- service role / migrações
  if tg_op = 'UPDATE' and new.id = auth.uid() and (new.papel <> old.papel or new.ativo <> old.ativo or new.mfa_obrigatorio <> old.mfa_obrigatorio) then
    raise exception 'Você não pode alterar o próprio papel, status ou exigência de MFA';
  end if;
  if (tg_op = 'DELETE' and old.papel = 'admin') or (tg_op = 'UPDATE' and old.papel = 'admin' and (new.papel <> 'admin' or not new.ativo)) then
    if (select count(*) from perfis where papel = 'admin' and ativo and id <> old.id) = 0 then
      raise exception 'É preciso manter ao menos um administrador ativo';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger t_proteger_perfis before update or delete on perfis for each row execute function proteger_perfis();

-- Escritório só altera os campos de resposta da demanda.
create or replace function demanda_resposta_escritorio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if escritorio_atual() is not null and (
     new.processo_id <> old.processo_id or new.escritorio_id <> old.escritorio_id or new.assunto <> old.assunto
     or new.mensagem <> old.mensagem or new.responder_ate is distinct from old.responder_ate or new.status not in ('aberta','respondida')) then
    raise exception 'Escritório só pode registrar a resposta da demanda';
  end if;
  if escritorio_atual() is not null and new.resposta is distinct from old.resposta then
    new.respondida_em := now(); new.respondida_por := auth.uid(); new.status := 'respondida';
  end if;
  return new;
end $$;
create trigger t_demanda_resposta before update on demandas for each row execute function demanda_resposta_escritorio();

-- ======================================================================
-- GATILHOS GERAIS
-- ======================================================================
create or replace function tocar_atualizado_em() returns trigger language plpgsql as $$
begin new.atualizado_em = now(); return new; end $$;
create trigger t_processos_atualizado before update on processos for each row execute function tocar_atualizado_em();
create trigger t_escritorios_atualizado before update on escritorios for each row execute function tocar_atualizado_em();
create trigger t_dividas_atualizado before update on dividas for each row execute function tocar_atualizado_em();

create or replace function auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare rid text;
begin
  rid := coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id',
                  (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'chave', '');
  insert into auditoria (tabela, registro_id, acao, antes, depois, usuario_id, papel)
  values (tg_table_name, rid, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          auth.uid(), (select papel from perfis where id = auth.uid()));
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['processos','publicacoes','prazos','demandas','mensagens','custas','acordos','acordo_parcelas','dividas',
                           'escritorios','parametros','fechamentos','indices_mensais','feriados','perfis','convites','permissoes'] loop
    execute format('create trigger t_auditoria after insert or update or delete on %I for each row execute function auditar()', t);
  end loop;
end $$;

-- ======================================================================
-- VIEWS
-- ======================================================================
create or replace view v_painel with (security_invoker = true) as
select
  coalesce(sum(valor_atualizado) filter (where polo = 'passivo' and prognostico = 'provavel'), 0) as provavel,
  coalesce(sum(valor_atualizado) filter (where polo = 'passivo' and prognostico = 'possivel'), 0) as possivel,
  coalesce(sum(valor_atualizado) filter (where polo = 'passivo' and prognostico = 'remoto'), 0) as remoto,
  coalesce(sum(valor_atualizado) filter (where polo = 'passivo' and prognostico is null), 0) as sem_prognostico,
  count(*) filter (where polo = 'passivo' and prognostico is null) as qtd_sem_prognostico,
  coalesce(sum(valor_atualizado) filter (where polo = 'ativo' and titular = 'vulp'), 0) as a_recuperar_vulp,
  coalesce(sum(valor_atualizado) filter (where polo = 'ativo' and titular = 'cristina'), 0) as a_recuperar_cristina,
  count(*) filter (where polo = 'revisar') as qtd_polo_revisar,
  count(*) filter (where indice is null) as qtd_sem_indice
from processos where not encerrado;

-- O que o escritório enxerga: só os seus processos e sem valores, prognóstico, cessão ou anotações internas.
create or replace view v_escritorio_processos as
select p.id, p.numero_cnj, p.incidente, p.tribunal_sigla, p.parte_contraria, p.acao, p.classe, p.vara, p.foro,
       p.fase, p.distribuido_em, p.ultimo_andamento_em, p.ultimo_andamento, p.url_tribunal
from processos p
where e_escritorio() and p.escritorio_id = escritorio_atual() and not p.encerrado;

-- ======================================================================
-- RLS
-- ======================================================================
do $$ declare t text; begin
  foreach t in array array['papeis','permissoes','escritorios','perfis','convites','dominios_permitidos','processos','andamentos','publicacoes',
                           'prazos','demandas','mensagens','custas','acordos','acordo_parcelas','dividas','indices_mensais','feriados',
                           'parametros','fechamentos','execucoes','auditoria'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;
revoke all on v_painel, v_escritorio_processos from anon;
revoke execute on function hook_antes_criar_usuario(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function hook_antes_criar_usuario(jsonb) to supabase_auth_admin;
  end if;
end $$;

-- Papéis internos: leitura e escrita pela matriz de permissões.
do $$ declare t text; begin
  foreach t in array array['processos','andamentos','publicacoes','prazos','demandas','mensagens','custas','acordos','acordo_parcelas',
                           'dividas','indices_mensais','feriados','parametros','fechamentos','escritorios','execucoes'] loop
    execute format($f$create policy interno_le on %I for select to authenticated using (pode(%L, 'ler'))$f$, t, t);
    execute format($f$create policy interno_insere on %I for insert to authenticated with check (pode(%L, 'escrever'))$f$, t, t);
    execute format($f$create policy interno_altera on %I for update to authenticated using (pode(%L, 'escrever')) with check (pode(%L, 'escrever'))$f$, t, t, t);
    execute format($f$create policy interno_exclui on %I for delete to authenticated using (pode(%L, 'escrever'))$f$, t, t);
  end loop;
end $$;

-- Auditoria: só leitura, para quem tem permissão; ninguém altera nem apaga.
create policy auditoria_le on auditoria for select to authenticated using (pode('auditoria', 'ler'));
revoke insert, update, delete, truncate on auditoria from authenticated;

-- Acesso: papéis e permissões visíveis a todos os internos; só admin altera.
create policy papeis_le on papeis for select to authenticated using (sessao_valida());
create policy permissoes_le on permissoes for select to authenticated using (sessao_valida() and not e_escritorio());
create policy permissoes_admin on permissoes for all to authenticated using (sessao_valida() and papel_atual() = 'admin') with check (sessao_valida() and papel_atual() = 'admin');
create policy perfis_proprio on perfis for select to authenticated using (id = auth.uid());
create policy perfis_internos on perfis for select to authenticated using (sessao_valida() and not e_escritorio());
create policy perfis_admin on perfis for all to authenticated using (sessao_valida() and papel_atual() = 'admin') with check (sessao_valida() and papel_atual() = 'admin');
create policy convites_admin on convites for all to authenticated using (sessao_valida() and papel_atual() = 'admin') with check (sessao_valida() and papel_atual() = 'admin');
create policy dominios_admin on dominios_permitidos for all to authenticated using (sessao_valida() and papel_atual() = 'admin') with check (sessao_valida() and papel_atual() = 'admin');

-- Escritórios: só o que foi atribuído a eles.
create policy escritorio_prazos on prazos for select to authenticated using (e_escritorio() and escritorio_id = escritorio_atual());
create policy escritorio_demandas_le on demandas for select to authenticated using (e_escritorio() and escritorio_id = escritorio_atual());
create policy escritorio_demandas_responde on demandas for update to authenticated
  using (e_escritorio() and escritorio_id = escritorio_atual()) with check (e_escritorio() and escritorio_id = escritorio_atual());
create policy escritorio_mensagens_le on mensagens for select to authenticated
  using (e_escritorio() and exists (select 1 from demandas d where d.id = demanda_id and d.escritorio_id = escritorio_atual()));
create policy escritorio_mensagens_envia on mensagens for insert to authenticated
  with check (e_escritorio() and autor_id = auth.uid() and exists (select 1 from demandas d where d.id = demanda_id and d.escritorio_id = escritorio_atual()));
create policy escritorio_custas_le on custas for select to authenticated using (e_escritorio() and escritorio_id = escritorio_atual());
create policy escritorio_custas_lanca on custas for insert to authenticated
  with check (e_escritorio() and escritorio_id = escritorio_atual() and status = 'solicitada');
create policy escritorio_proprio on escritorios for select to authenticated using (e_escritorio() and id = escritorio_atual());

grant select on v_escritorio_processos to authenticated;

-- ======================================================================
-- STORAGE: guias, comprovantes e anexos (bucket privado)
-- Caminho: <escritorio_id ou 'interno'>/<tabela>/<arquivo>
-- ======================================================================
insert into storage.buckets (id, name, public) values ('documentos', 'documentos', false) on conflict do nothing;
create policy docs_internos on storage.objects for all to authenticated
  using (bucket_id = 'documentos' and pode('custas', 'ler'))
  with check (bucket_id = 'documentos' and pode('custas', 'escrever'));
create policy docs_escritorio on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and e_escritorio() and (storage.foldername(name))[1] = escritorio_atual()::text);
create policy docs_escritorio_envia on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and e_escritorio() and (storage.foldername(name))[1] = escritorio_atual()::text);
