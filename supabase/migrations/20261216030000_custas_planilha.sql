-- Custas: o status vem da planilha "Controle de Custas" do financeiro (pedido da Micaelly, 15/12/2026).
--
-- Como funciona:
--  1. O escritório continua pedindo a guia pelo Google Forms. A resposta cai na aba "Respostas ao formulário 2".
--  2. O financeiro continua copiando para a aba "Gestão de Custas" e mudando o Status (Pendente, Lançado no Bimer, Pago).
--  3. Um script da própria planilha (Apps Script, ver docs/CUSTAS-PLANILHA.md) manda as linhas das duas abas para cá:
--     na hora em que o formulário é enviado, na hora em que alguém edita a Gestão e, por garantia, a cada 15 minutos.
--  4. Cada linha ganha um código na coluna "ID Vulp Jus" (escondida). É ele que amarra a linha à custa do sistema.
--     Na primeira vez, a linha é amarrada à custa que já veio na carga inicial com o mesmo processo e o mesmo valor.
--
-- No sistema, a custa passa por: Solicitada (veio do formulário) → Pendente → Lançado no Bimer → Pago.
-- Quem manda no status é a planilha: no sistema ele fica travado para as custas que já estão na Gestão de Custas.

alter table custas
  add column if not exists planilha_form_id text unique,     -- "ID Vulp Jus" da linha do formulário
  add column if not exists planilha_gestao_id text unique,   -- "ID Vulp Jus" da linha da Gestão de Custas
  add column if not exists planilha_sinc_em timestamptz,
  add column if not exists observacao text;

-- Números de processo como vêm da planilha: só os dígitos.
create or replace function digitos(t text) returns text language sql immutable as $$ select regexp_replace(coalesce(t, ''), '\D', '', 'g') $$;
create or replace function cnj_formatado(t text) returns text language sql immutable as $$
  select case when length(digitos(t)) = 20 then
    substr(digitos(t), 1, 7) || '-' || substr(digitos(t), 8, 2) || '.' || substr(digitos(t), 10, 4) || '.' || substr(digitos(t), 14, 1) || '.' || substr(digitos(t), 15, 2) || '.' || substr(digitos(t), 17, 4)
  else nullif(trim(coalesce(t, '')), '') end
$$;
-- "R$ 1.234,56", "565,96", "1200" → número
create or replace function valor_planilha(t text) returns numeric language plpgsql immutable as $$
declare s text := regexp_replace(coalesce(t, ''), '[^0-9,.-]', '', 'g');
begin
  if s = '' then return null; end if;
  if s like '%,%' then s := replace(replace(s, '.', ''), ',', '.'); end if;
  return round(s::numeric, 2);
exception when others then return null;
end $$;

create or replace function status_planilha(t text) returns status_custa language sql immutable as $$
  select case
    when lower(trim(coalesce(t, ''))) ~ '^pag' then 'paga'
    when lower(trim(coalesce(t, ''))) ~ 'bimer' then 'lancada_bimer'
    when lower(trim(coalesce(t, ''))) ~ '^cancel' then 'cancelada'
    else 'a_pagar' end::status_custa
$$;

-- Recebe as linhas da planilha. Chamada pelo Apps Script com a chave pública do Supabase e o segredo da planilha
-- (guardado no cofre como 'planilha_custas_segredo'). Devolve o que fez e as linhas que ficaram sem processo.
create or replace function custas_planilha(segredo text, linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l jsonb; aba text; lid text; dig text; num text; v numeric; pid uuid; esc uuid; c custas; achou boolean;
  criadas int := 0; atualizadas int := 0; sem_proc jsonb := '[]'::jsonb; ignoradas int := 0;
begin
  if segredo is null or segredo = '' or not exists (
       select 1 from vault.decrypted_secrets where name = 'planilha_custas_segredo' and decrypted_secret = segredo) then
    raise exception 'Segredo da planilha inválido' using errcode = '28000';
  end if;
  if jsonb_typeof(linhas) <> 'array' or jsonb_array_length(linhas) > 5000 then
    raise exception 'Envie no máximo 5000 linhas por vez';
  end if;

  for l in select * from jsonb_array_elements(linhas) loop
    aba := l ->> 'aba'; lid := nullif(trim(l ->> 'id'), '');
    v := valor_planilha(l ->> 'valor');
    if aba not in ('formulario', 'gestao') or lid is null or v is null then ignoradas := ignoradas + 1; continue; end if;
    dig := digitos(l ->> 'numero'); num := cnj_formatado(l ->> 'numero');
    pid := null; esc := null;
    if length(dig) = 20 then
      select id, escritorio_id into pid, esc from processos where numero_digitos = dig order by incidente, criado_em limit 1;
    end if;

    -- 1) a linha já está amarrada a uma custa
    select * into c from custas where (aba = 'formulario' and planilha_form_id = lid) or (aba = 'gestao' and planilha_gestao_id = lid);
    achou := found;
    -- 2) primeira vez: amarra à custa do mesmo processo e valor que ainda não tem linha desta aba
    --    (a da carga inicial ou a que já veio da outra aba)
    if not achou then
      select * into c from custas x
       where x.valor = v and x.origem in ('gestao_planilha', 'formulario', 'planilha')
         and (case when aba = 'formulario' then x.planilha_form_id is null else x.planilha_gestao_id is null end)
         and (case when dig <> '' then digitos(x.numero_cnj) = dig
                   else x.numero_cnj is null and lower(trim(coalesce(x.parte, ''))) = lower(trim(coalesce(l ->> 'parte', ''))) end)
       order by (x.origem = case when aba = 'gestao' then 'gestao_planilha' else 'formulario' end) desc,
                abs(coalesce(x.prazo_fatal, x.criado_em::date) - coalesce(nullif(l ->> 'data', '')::date, x.criado_em::date)), x.criado_em
       limit 1;
      achou := found;
    end if;

    if not achou then
      insert into custas (numero_cnj, processo_id, escritorio_id, parte, descricao, valor, prazo_fatal, status, guia_path,
                          comprovante_path, pago_em, observacao, origem, tipo, planilha_form_id, planilha_gestao_id, planilha_sinc_em, criado_em)
      values (num, pid, esc, nullif(l ->> 'parte', ''), coalesce(nullif(trim(l ->> 'descricao'), ''), 'Custa'), v,
              nullif(l ->> 'prazo', '')::date,
              case when aba = 'gestao' then status_planilha(l ->> 'status') else 'solicitada' end,
              nullif(l ->> 'guia', ''), nullif(l ->> 'comprovante', ''),
              case when aba = 'gestao' then nullif(l ->> 'pago_em', '')::date end, nullif(l ->> 'obs', ''), 'planilha',
              case when coalesce(l ->> 'descricao', '') ~* '(dep[oó]sito\s*recursal|\mdep\.?\s*rec(ursal)?\M)' then 'deposito_recursal' else 'custa' end,
              case when aba = 'formulario' then lid end, case when aba = 'gestao' then lid end, now(),
              coalesce(nullif(l ->> 'data', '')::date::timestamptz, now()));
      criadas := criadas + 1;
    elsif aba = 'gestao' then
      -- A Gestão de Custas manda no status, no pagamento e no comprovante.
      update custas set
        planilha_gestao_id = lid, origem = 'planilha', planilha_sinc_em = now(),
        numero_cnj = coalesce(num, numero_cnj), processo_id = coalesce(pid, processo_id), escritorio_id = coalesce(escritorio_id, esc),
        parte = coalesce(nullif(l ->> 'parte', ''), parte), descricao = coalesce(nullif(trim(l ->> 'descricao'), ''), descricao), valor = v,
        prazo_fatal = coalesce(nullif(l ->> 'prazo', '')::date, prazo_fatal),
        status = status_planilha(l ->> 'status'),
        guia_path = coalesce(guia_path, nullif(l ->> 'guia', '')), comprovante_path = coalesce(nullif(l ->> 'comprovante', ''), comprovante_path),
        pago_em = case when status_planilha(l ->> 'status') = 'paga'
                       then coalesce(nullif(l ->> 'pago_em', '')::date, pago_em, current_date) end,
        observacao = nullif(l ->> 'obs', '')
      where id = c.id
        and (planilha_gestao_id is distinct from lid or numero_cnj is distinct from coalesce(num, numero_cnj) or processo_id is distinct from coalesce(pid, processo_id)
             or valor <> v or status <> status_planilha(l ->> 'status') or prazo_fatal is distinct from coalesce(nullif(l ->> 'prazo', '')::date, prazo_fatal)
             or comprovante_path is distinct from coalesce(nullif(l ->> 'comprovante', ''), comprovante_path)
             or observacao is distinct from nullif(l ->> 'obs', '') or descricao is distinct from coalesce(nullif(trim(l ->> 'descricao'), ''), descricao)
             or (status_planilha(l ->> 'status') = 'paga' and pago_em is distinct from coalesce(nullif(l ->> 'pago_em', '')::date, pago_em, current_date)));
      if found then atualizadas := atualizadas + 1; end if;
    else
      -- O formulário traz o pedido: guia (link do Drive), prazo fatal e descrição. Não mexe no status do financeiro.
      update custas set
        planilha_form_id = lid, origem = 'planilha', planilha_sinc_em = now(),
        numero_cnj = coalesce(numero_cnj, num), processo_id = coalesce(processo_id, pid), escritorio_id = coalesce(escritorio_id, esc),
        parte = coalesce(parte, nullif(l ->> 'parte', '')),
        guia_path = case when coalesce(l ->> 'guia', '') ~ '^https://' then l ->> 'guia' else coalesce(guia_path, nullif(l ->> 'guia', '')) end,
        prazo_fatal = coalesce(prazo_fatal, nullif(l ->> 'prazo', '')::date)
      where id = c.id
        and (planilha_form_id is distinct from lid or processo_id is null and pid is not null
             or (coalesce(l ->> 'guia', '') ~ '^https://' and guia_path is distinct from l ->> 'guia') or prazo_fatal is null and nullif(l ->> 'prazo', '') is not null);
      if found then atualizadas := atualizadas + 1; end if;
    end if;

    if pid is null and (select processo_id from custas where planilha_form_id = lid or planilha_gestao_id = lid limit 1) is null then
      sem_proc := sem_proc || jsonb_build_object('aba', aba, 'id', lid, 'numero', l ->> 'numero', 'parte', l ->> 'parte', 'valor', v,
                                                 'motivo', case when dig = '' then 'sem número' when length(dig) <> 20 then 'número incompleto' else 'processo fora da carteira' end);
    end if;
  end loop;

  insert into execucoes (job, terminado_em, status, resumo) values ('custas_planilha', now(), 'ok',
    jsonb_build_object('linhas', jsonb_array_length(linhas), 'criadas', criadas, 'atualizadas', atualizadas, 'sem_processo', jsonb_array_length(sem_proc), 'ignoradas', ignoradas));
  return jsonb_build_object('linhas', jsonb_array_length(linhas), 'criadas', criadas, 'atualizadas', atualizadas, 'ignoradas', ignoradas, 'sem_processo', sem_proc);
end $$;
revoke all on function custas_planilha(text, jsonb) from public;
grant execute on function custas_planilha(text, jsonb) to anon, authenticated;

-- No sistema, o status, o valor e o pagamento das custas que estão na Gestão de Custas ficam travados:
-- quem muda é o financeiro, na planilha. O resto (processo, descrição, tipo) pode ser ajustado.
create or replace function custas_trava_planilha() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.planilha_gestao_id is not null and (
       new.status <> old.status or new.valor <> old.valor or new.pago_em is distinct from old.pago_em
       or new.comprovante_path is distinct from old.comprovante_path) then
    raise exception 'O status desta custa vem da planilha do financeiro (Controle de Custas). Altere lá.';
  end if;
  if auth.uid() is not null and tg_op = 'DELETE' and old.planilha_gestao_id is not null then
    raise exception 'Esta custa está na planilha do financeiro. Para tirá-la, apague a linha lá.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists t_custas_trava_planilha on custas;
create trigger t_custas_trava_planilha before update or delete on custas for each row execute function custas_trava_planilha();

-- Totais de custas por processo, somando os vinculados no principal (aba Custas da ficha).
create or replace view v_custas_processo with (security_invoker = true) as
with raiz as (select id, coalesce(principal_id, id) as raiz from processos)
select r.raiz as processo_id,
       count(*) as custas,
       coalesce(sum(c.valor) filter (where c.status = 'paga' and c.tipo = 'custa'), 0) as pagas,
       coalesce(sum(c.valor) filter (where c.status in ('solicitada', 'a_pagar', 'lancada_bimer') and c.tipo = 'custa'), 0) as em_andamento,
       coalesce(sum(c.valor) filter (where c.tipo = 'deposito_recursal' and c.status = 'paga'), 0) as depositos_recursais
  from custas c join raiz r on r.id = c.processo_id
 group by r.raiz;
revoke all on v_custas_processo from anon;
grant select on v_custas_processo to authenticated;
