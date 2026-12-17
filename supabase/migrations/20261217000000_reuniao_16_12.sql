-- Ajustes da reunião de 16/12/2026 (Fernanda, Micaelly, Rafaela, Rafael).
--
-- 1. Publicações: o escritório só dá ciência. Confirmar prazo, ciência sem prazo e descarte ficam com o jurídico.
-- 2. Acordos: à vista, entrada + parcelas, ou tudo parcelado. A entrada é a parcela 0.
-- 3. Cristina (antiga dona): marcação também no acordo e no recebimento; o que é dela fica fora do balanço da Vulp.
-- 4. Acordo que cobre vários processos (execução, embargos): os outros ficam vinculados ao principal do acordo.
-- 5. Acordo sem processo: entra para ser ligado depois (linhas da planilha sem número).
-- 6. Planilha de custas: pedido duplicado ("ERRO SOLIC. / CUSTA JÁ PAGA") conta como cancelado; "1.200" é mil e duzentos.

-- ============================================================== 1. ciência do escritório na publicação
alter table publicacoes
  add column if not exists ciencia_em timestamptz,
  add column if not exists ciencia_por uuid references perfis(id);

create or replace function publicacoes_ciencia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if escritorio_atual() is not null then
    if (to_jsonb(new) - array['ciencia_em', 'ciencia_por']) is distinct from (to_jsonb(old) - array['ciencia_em', 'ciencia_por']) then
      raise exception 'O escritório só dá ciência na publicação. Confirmar prazo, ciência sem prazo e descarte ficam com o jurídico da Vulp Air.';
    end if;
  elsif auth.uid() is not null and new.ciencia_em is distinct from old.ciencia_em then
    raise exception 'A ciência é do escritório responsável pelo processo.';
  end if;
  if new.ciencia_em is distinct from old.ciencia_em then
    if new.ciencia_em is null then new.ciencia_por := null;
    else new.ciencia_em := now(); new.ciencia_por := auth.uid(); end if;
  end if;
  return new;
end $$;
drop trigger if exists t_publicacoes_ciencia on publicacoes;
create trigger t_publicacoes_ciencia before update on publicacoes for each row execute function publicacoes_ciencia();

update papeis set descricao = 'Acompanha os processos atribuídos ao escritório: conversa, custas e acordos. Na publicação, só dá ciência. Não vê Indicadores nem os outros escritórios.'
 where papel = 'escritorio';

-- ============================================================== 2. formas de pagamento do acordo
alter table acordos drop constraint if exists acordos_forma_pagamento_check;
alter table acordos add constraint acordos_forma_pagamento_check check (forma_pagamento in ('a_vista', 'entrada_parcelado', 'parcelado'));
alter table acordos
  add column if not exists valor_entrada numeric(16,2) check (valor_entrada is null or valor_entrada > 0),
  add column if not exists entrada_vencimento date;

-- ============================================================== 3. Cristina no acordo e no recebimento
alter table acordos add column if not exists titular titular_credito;
alter table recebimentos add column if not exists titular titular_credito;
update acordos a set titular = coalesce(p.titular, 'vulp') from processos p where p.id = a.processo_id and a.titular is null;
update acordos set titular = 'vulp' where titular is null;
update recebimentos r set titular = coalesce(
    (select a.titular from acordo_parcelas q join acordos a on a.id = q.acordo_id where q.id = r.parcela_id),
    (select titular from processos where id = r.processo_id), 'vulp')
 where titular is null;

-- Sem marcação, o acordo herda do processo, e o recebimento herda do acordo (ou do processo).
create or replace function acordos_titular() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.titular is null then
    new.titular := coalesce((select titular from processos where id = new.processo_id), 'vulp');
  end if;
  return new;
end $$;
drop trigger if exists t_acordos_titular on acordos;
create trigger t_acordos_titular before insert or update on acordos for each row execute function acordos_titular();

create or replace function recebimentos_titular() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.titular is null then
    new.titular := coalesce(
      (select a.titular from acordo_parcelas q join acordos a on a.id = q.acordo_id where q.id = new.parcela_id),
      (select titular from processos where id = new.processo_id), 'vulp');
  end if;
  return new;
end $$;
drop trigger if exists t_recebimentos_titular on recebimentos;
create trigger t_recebimentos_titular before insert or update on recebimentos for each row execute function recebimentos_titular();

-- Mudou a marcação ou o processo do acordo: os recebimentos das parcelas acompanham.
create or replace function acordos_propaga() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.titular is distinct from old.titular or new.processo_id is distinct from old.processo_id then
    update recebimentos r set titular = new.titular, processo_id = new.processo_id
      from acordo_parcelas q where q.id = r.parcela_id and q.acordo_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists t_acordos_propaga on acordos;
create trigger t_acordos_propaga after update of titular, processo_id on acordos for each row execute function acordos_propaga();

-- ============================================================== 4 e 5. vários processos; acordo sem processo
alter table acordos add column if not exists outros_processos uuid[] not null default '{}';
alter table acordos alter column processo_id drop not null;
alter table recebimentos alter column processo_id drop not null;

-- Parcela paga -> recebimento (agora com entrada, titular e acordo sem processo).
create or replace function parcela_recebimento() returns trigger language plpgsql security definer set search_path = public as $$
declare
  ac acordos%rowtype;
  rid uuid;
  v numeric(16,2);
  rot text;
begin
  if tg_op = 'DELETE' then return old; end if;
  if new.pago_em is null then
    delete from recebimentos where parcela_id = new.id;
    return new;
  end if;
  select * into ac from acordos where id = new.acordo_id;
  v := coalesce(new.valor_pago, new.valor);
  if v is null or v <= 0 then return new; end if;
  rot := case when new.numero = 0 then 'Acordo · entrada' else format('Acordo · parcela %s/%s', new.numero, ac.parcelas) end;
  select id into rid from recebimentos where parcela_id = new.id;
  if rid is null and ac.processo_id is not null then
    -- recebimento lançado à mão antes: mesmo processo, mesmo valor, mesmo mês -> só liga à parcela
    select id into rid from recebimentos
     where parcela_id is null and processo_id = ac.processo_id and valor = v
       and date_trunc('month', recebido_em) = date_trunc('month', new.pago_em)
     order by recebido_em limit 1;
  end if;
  if rid is null then
    insert into recebimentos (processo_id, recebido_em, valor, origem, nota, parcela_id, titular)
    values (ac.processo_id, new.pago_em, v, 'acordo', rot, new.id, ac.titular);
  else
    update recebimentos set processo_id = ac.processo_id, recebido_em = new.pago_em, valor = v, origem = 'acordo',
           nota = rot, parcela_id = new.id, titular = ac.titular
     where id = rid;
  end if;

  -- marcou a última parcela como paga na tela -> acordo cumprido (a importação decide o status sozinha)
  if tg_op = 'UPDATE' and old.pago_em is null and coalesce(current_setting('vj.importando', true), '') <> '1'
     and ac.status = 'aceita'
     and not exists (select 1 from acordo_parcelas where acordo_id = ac.id and pago_em is null)
     and (select count(*) from acordo_parcelas where acordo_id = ac.id and numero > 0) >= ac.parcelas then
    update acordos set status = 'cumprida' where id = ac.id;
  end if;
  return new;
end $$;

-- Importação da planilha de acordos: aceita acordo sem processo e os outros processos do mesmo caso.
-- itens: [{chave, processo_id|null, outros: [uuid], devedor, documento, forma, dia_vencimento, ultimo_vencimento, status, nota,
--          parcelas: [{numero, vencimento, valor, pago_em}]}]
create or replace function importar_acordos(itens jsonb) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  it jsonb; pc jsonb;
  aid uuid; pid uuid; outros uuid[]; existia boolean;
  n int; tot numeric;
  criados int := 0; atualizados int := 0; parcelas int := 0; sem int := 0; vinculados int := 0; k int;
begin
  perform set_config('vj.importando', '1', true);
  for it in select * from jsonb_array_elements(itens) loop
    pid := nullif(it ->> 'processo_id', '')::uuid;
    select coalesce(array_agg(x::uuid), '{}') into outros
      from jsonb_array_elements_text(coalesce(it -> 'outros', '[]'::jsonb)) x where x::uuid is distinct from pid;
    n := jsonb_array_length(it -> 'parcelas');
    select coalesce(sum((x ->> 'valor')::numeric), 0) into tot from jsonb_array_elements(it -> 'parcelas') x;
    select id into aid from acordos where chave = it ->> 'chave';
    existia := aid is not null;
    if existia then
      update acordos set processo_id = coalesce(pid, processo_id), outros_processos = case when cardinality(outros) > 0 then outros else outros_processos end,
             devedor = it ->> 'devedor', documento = nullif(it ->> 'documento', ''),
             forma_pagamento = it ->> 'forma', dia_vencimento = nullif(it ->> 'dia_vencimento', '')::smallint,
             ultimo_vencimento = nullif(it ->> 'ultimo_vencimento', '')::date, nota = nullif(it ->> 'nota', ''),
             parcelas = greatest(n, 1), valor_total = tot, valor_base = tot
       where id = aid;
      atualizados := atualizados + 1;
    else
      insert into acordos (processo_id, outros_processos, faixa, valor_base, desconto_pct, parcelas, valor_total, fora_da_alcada, status,
                           forma_pagamento, dia_vencimento, ultimo_vencimento, devedor, documento, nota, origem, chave, criado_por)
      values (pid, outros, null, tot, null, greatest(n, 1), tot, false, 'aceita',
              it ->> 'forma', nullif(it ->> 'dia_vencimento', '')::smallint, nullif(it ->> 'ultimo_vencimento', '')::date,
              it ->> 'devedor', nullif(it ->> 'documento', ''), nullif(it ->> 'nota', ''), 'planilha', it ->> 'chave', auth.uid())
      returning id into aid;
      criados := criados + 1;
    end if;
    if pid is null and (select processo_id from acordos where id = aid) is null then sem := sem + 1; end if;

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
    delete from acordo_parcelas where acordo_id = aid and numero > n and pago_em is null;

    if pid is not null then
      update processos set polo = 'ativo', a_revisar = false where id = pid and polo = 'revisar';
      -- execução, embargos etc. do mesmo caso: viram vinculados do processo do acordo (indicadores e provisão contam uma vez)
      if cardinality(outros) > 0 then
        update processos set principal_id = pid, vinculo = coalesce(vinculo, 'outro')
         where id = any(outros) and id <> pid and principal_id is null
           and not exists (select 1 from processos f where f.principal_id = processos.id);
        get diagnostics k = row_count; vinculados := vinculados + k;
      end if;
    end if;

    update acordos set status = case when it ->> 'status' = 'cumprida' or (existia and status = 'cumprida') then 'cumprida' else 'aceita' end
     where id = aid;
  end loop;
  perform set_config('vj.importando', '', true);
  return jsonb_build_object('criados', criados, 'atualizados', atualizados, 'parcelas', parcelas, 'sem_processo', sem, 'vinculados', vinculados);
end $$;
revoke all on function importar_acordos(jsonb) from public, anon;
grant execute on function importar_acordos(jsonb) to authenticated;

-- Ligar depois um acordo que entrou sem processo (ou trocar o processo): vale para o jurídico.
-- Os recebimentos das parcelas acompanham (t_acordos_propaga) e o processo passa a polo ativo.
create or replace function acordo_liga_processo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.processo_id is not null and new.processo_id is distinct from old.processo_id then
    update processos set polo = 'ativo', a_revisar = false where id = new.processo_id and polo = 'revisar';
    if new.status = 'cumprida' then
      update processos set encerrado = true, resultado = coalesce(nullif(trim(resultado), ''), 'Acordo cumprido')
       where id = new.processo_id and not encerrado;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists t_acordo_liga_processo on acordos;
create trigger t_acordo_liga_processo after update of processo_id on acordos for each row execute function acordo_liga_processo();

-- ============================================================== 6. planilha de custas
-- "R$ 1.234,56", "565,96", "1200", "R$ 348.77", "1.200" (mil e duzentos), "R$ 1.218,96." -> número
create or replace function valor_planilha(t text) returns numeric language plpgsql immutable as $$
declare s text := regexp_replace(coalesce(t, ''), '[^0-9,.-]', '', 'g');
begin
  s := regexp_replace(s, '[.,]+$', '');                       -- ponto ou vírgula sobrando no fim
  if s = '' then return null; end if;
  if s like '%,%' then s := replace(replace(s, '.', ''), ',', '.');
  elsif s ~ '^-?\d{1,3}(\.\d{3})+$' then s := replace(s, '.', '');   -- só separador de milhar
  end if;
  return round(s::numeric, 2);
exception when others then return null;
end $$;

-- Pedido feito por engano: o financeiro marca "ERRO SOLIC." / "CUSTA JÁ PAGA" na observação.
create or replace function status_planilha(t text, obs text) returns status_custa language sql immutable as $$
  select case
    when lower(coalesce(obs, '')) ~ '(erro\s*(de\s*)?solic|j[aá]\s*paga|duplicad)' then 'cancelada'::status_custa
    else status_planilha(t) end
$$;

-- custas_planilha passa a usar o status com a observação (mesma função de 16/12, só troca a chamada)
do $$
declare def text;
begin
  select pg_get_functiondef('custas_planilha(text, jsonb)'::regprocedure) into def;
  def := replace(def, 'status_planilha(l ->> ''status'')', 'status_planilha(l ->> ''status'', l ->> ''obs'')');
  execute def;
end $$;
revoke all on function custas_planilha(text, jsonb) from public;
grant execute on function custas_planilha(text, jsonb) to anon, authenticated;
