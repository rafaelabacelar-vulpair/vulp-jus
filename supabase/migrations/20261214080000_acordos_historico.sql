-- Histórico de acordos de recuperação de crédito (pedido da Fernanda, 14/12/2026).
-- Fonte: planilha "Recuperação de crédito judicial" do jurídico, uma aba por ano (2024, 2025, 2026),
-- com razão social, CNPJ/CPF, forma (à vista ou parcelado), dia de vencimento, último vencimento
-- e o valor pago em cada mês.
--
-- 1. Acordos passam a aceitar os que vieram da planilha, sem faixa nem desconto da POL-142.
-- 2. Cada parcela paga vira um recebimento (indicador "valor recuperado"), inclusive as marcadas
--    como pagas depois, na tela.
-- 3. Acordo cumprido encerra o processo: ele continua no sistema, com o histórico, mas sai da provisão.

-- ---------------------------------------------------------------- 1. acordos
alter table acordos
  alter column faixa drop not null,
  alter column valor_base drop not null,
  alter column desconto_pct drop not null,
  alter column fora_da_alcada set default false,
  add column if not exists forma_pagamento text check (forma_pagamento in ('a_vista', 'parcelado')),
  add column if not exists dia_vencimento smallint check (dia_vencimento between 1 and 31),
  add column if not exists ultimo_vencimento date,
  add column if not exists devedor text,
  add column if not exists documento text,
  add column if not exists nota text,
  add column if not exists origem text not null default 'sistema' check (origem in ('sistema', 'planilha')),
  add column if not exists chave text;                   -- devedor normalizado: reimportar a planilha atualiza o mesmo acordo
create unique index if not exists acordos_chave on acordos (chave) where chave is not null;
create index if not exists acordos_proc on acordos (processo_id);

update acordos set forma_pagamento = case when parcelas > 1 then 'parcelado' else 'a_vista' end where forma_pagamento is null;

-- ---------------------------------------------------------------- 2. parcela paga -> recebimento
alter table recebimentos add column if not exists parcela_id uuid references acordo_parcelas(id) on delete cascade;
create unique index if not exists recebimentos_parcela on recebimentos (parcela_id) where parcela_id is not null;

create or replace function parcela_recebimento() returns trigger language plpgsql security definer set search_path = public as $$
declare
  ac acordos%rowtype;
  rid uuid;
  v numeric(16,2);
begin
  if tg_op = 'DELETE' then return old; end if;                       -- o recebimento sai junto (on delete cascade)
  if new.pago_em is null then
    delete from recebimentos where parcela_id = new.id;
    return new;
  end if;
  select * into ac from acordos where id = new.acordo_id;
  v := coalesce(new.valor_pago, new.valor);
  if v is null or v <= 0 then return new; end if;
  select id into rid from recebimentos where parcela_id = new.id;
  if rid is null then
    -- recebimento lançado à mão antes: mesmo processo, mesmo valor, mesmo mês -> só liga à parcela
    select id into rid from recebimentos
     where parcela_id is null and processo_id = ac.processo_id and valor = v
       and date_trunc('month', recebido_em) = date_trunc('month', new.pago_em)
     order by recebido_em limit 1;
  end if;
  if rid is null then
    insert into recebimentos (processo_id, recebido_em, valor, origem, nota, parcela_id)
    values (ac.processo_id, new.pago_em, v, 'acordo', format('Acordo · parcela %s/%s', new.numero, ac.parcelas), new.id);
  else
    update recebimentos set processo_id = ac.processo_id, recebido_em = new.pago_em, valor = v, origem = 'acordo',
           nota = format('Acordo · parcela %s/%s', new.numero, ac.parcelas), parcela_id = new.id
     where id = rid;
  end if;

  -- marcou a última parcela como paga na tela -> acordo cumprido (a importação decide o status sozinha)
  if tg_op = 'UPDATE' and old.pago_em is null and coalesce(current_setting('vj.importando', true), '') <> '1'
     and ac.status = 'aceita'
     and not exists (select 1 from acordo_parcelas where acordo_id = ac.id and pago_em is null)
     and (select count(*) from acordo_parcelas where acordo_id = ac.id) >= ac.parcelas then
    update acordos set status = 'cumprida' where id = ac.id;
  end if;
  return new;
end $$;
drop trigger if exists t_parcela_recebimento on acordo_parcelas;
create trigger t_parcela_recebimento after insert or update or delete on acordo_parcelas
  for each row execute function parcela_recebimento();

-- parcelas já pagas antes desta versão também entram no valor recuperado
update acordo_parcelas set pago_em = pago_em where pago_em is not null;

-- ---------------------------------------------------------------- 3. acordo cumprido encerra o processo
create or replace function acordo_encerra_processo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cumprida' and (tg_op = 'INSERT' or old.status is distinct from 'cumprida') then
    update processos
       set encerrado = true,
           resultado = coalesce(nullif(trim(resultado), ''), 'Acordo cumprido')
     where id = new.processo_id and (not encerrado or coalesce(trim(resultado), '') = '');
  end if;
  return new;
end $$;
drop trigger if exists t_acordo_encerra on acordos;
create trigger t_acordo_encerra after insert or update of status on acordos
  for each row execute function acordo_encerra_processo();

-- ---------------------------------------------------------------- importação da planilha
-- itens: [{chave, processo_id, devedor, documento, forma, dia_vencimento, ultimo_vencimento, status, nota,
--          parcelas: [{numero, vencimento, valor, pago_em}]}]
-- Reimportar atualiza o mesmo acordo pela chave. Parcela paga na tela continua paga.
-- Roda com as permissões de quem chama (regras de acesso de acordos e acordo_parcelas).
create or replace function importar_acordos(itens jsonb) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  it jsonb; pc jsonb;
  aid uuid; existia boolean;
  n int; tot numeric;
  criados int := 0; atualizados int := 0; parcelas int := 0;
begin
  perform set_config('vj.importando', '1', true);
  for it in select * from jsonb_array_elements(itens) loop
    n := jsonb_array_length(it -> 'parcelas');
    select coalesce(sum((x ->> 'valor')::numeric), 0) into tot from jsonb_array_elements(it -> 'parcelas') x;
    select id into aid from acordos where chave = it ->> 'chave';
    existia := aid is not null;
    if existia then
      update acordos set processo_id = (it ->> 'processo_id')::uuid, devedor = it ->> 'devedor', documento = nullif(it ->> 'documento', ''),
             forma_pagamento = it ->> 'forma', dia_vencimento = nullif(it ->> 'dia_vencimento', '')::smallint,
             ultimo_vencimento = nullif(it ->> 'ultimo_vencimento', '')::date, nota = nullif(it ->> 'nota', ''),
             parcelas = greatest(n, 1), valor_total = tot, valor_base = tot
       where id = aid;
      atualizados := atualizados + 1;
    else
      insert into acordos (processo_id, faixa, valor_base, desconto_pct, parcelas, valor_total, fora_da_alcada, status,
                           forma_pagamento, dia_vencimento, ultimo_vencimento, devedor, documento, nota, origem, chave, criado_por)
      values ((it ->> 'processo_id')::uuid, null, tot, null, greatest(n, 1), tot, false, 'aceita',
              it ->> 'forma', nullif(it ->> 'dia_vencimento', '')::smallint, nullif(it ->> 'ultimo_vencimento', '')::date,
              it ->> 'devedor', nullif(it ->> 'documento', ''), nullif(it ->> 'nota', ''), 'planilha', it ->> 'chave', auth.uid())
      returning id into aid;
      criados := criados + 1;
    end if;

    for pc in select * from jsonb_array_elements(it -> 'parcelas') loop
      insert into acordo_parcelas (acordo_id, numero, vencimento, valor, pago_em, valor_pago)
      values (aid, (pc ->> 'numero')::smallint, (pc ->> 'vencimento')::date, (pc ->> 'valor')::numeric,
              nullif(pc ->> 'pago_em', '')::date, case when nullif(pc ->> 'pago_em', '') is null then null else (pc ->> 'valor')::numeric end)
      on conflict (acordo_id, numero) do update
        set vencimento = excluded.vencimento, valor = excluded.valor,
            pago_em = coalesce(excluded.pago_em, acordo_parcelas.pago_em),
            valor_pago = coalesce(excluded.valor_pago, acordo_parcelas.valor_pago);
      parcelas := parcelas + 1;
    end loop;
    -- parcelas projetadas que a planilha não traz mais (e que ninguém marcou como paga)
    delete from acordo_parcelas where acordo_id = aid and numero > n and pago_em is null;

    -- acordo de recuperação de crédito: quem recebe é a Vulp, então o processo é polo ativo
    update processos set polo = 'ativo', a_revisar = false where id = (it ->> 'processo_id')::uuid and polo = 'revisar';

    -- cumprido continua cumprido; os demais seguem o que a planilha mostra
    update acordos set status = case when it ->> 'status' = 'cumprida' or (existia and status = 'cumprida') then 'cumprida' else 'aceita' end
     where id = aid;
  end loop;
  perform set_config('vj.importando', '', true);
  return jsonb_build_object('criados', criados, 'atualizados', atualizados, 'parcelas', parcelas);
end $$;
revoke all on function importar_acordos(jsonb) from public, anon;
grant execute on function importar_acordos(jsonb) to authenticated;
