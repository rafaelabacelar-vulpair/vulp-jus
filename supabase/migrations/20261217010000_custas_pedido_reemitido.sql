-- Planilha de custas (17/12/2026, depois da primeira sincronização).
-- 5 pedidos do formulário tinham valor diferente da linha da Gestão de Custas (guia reemitida, 2ª via):
-- Exclusive Inn, Laguna, Núcleo de Medicina da Bahia, Lavanda Lavanderia e Luiz Augusto Cugnier.
-- Como o sistema juntava as duas abas pelo processo e pelo valor, cada pedido ficou como uma custa separada,
-- parada em "Solicitada", somando R$ 460,82 em andamento que já estavam pagos.
--
-- 1. Quando o valor não bate, o pedido e a linha da Gestão do mesmo processo com prazo fatal até 10 dias de distância
--    são a mesma custa. Vale o valor da Gestão (quem manda é o financeiro).
-- 2. Junta os que já ficaram separados.
-- 3. Linha "Pago" sem data de pagamento na planilha fica sem data no sistema (antes recebia a data do dia da sincronização).

CREATE OR REPLACE FUNCTION public.custas_planilha(segredo text, linhas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l jsonb; aba text; lid text; dig text; num text; v numeric; pid uuid; esc uuid; c custas; achou boolean; dref date;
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
    -- 3) valor diferente (guia reemitida, 2ª via, valor digitado diferente): o pedido do formulário e a linha da Gestão
    --    do mesmo processo, com prazo fatal até 10 dias de distância, são a mesma custa. Vale o valor da Gestão.
    if not achou and length(dig) = 20 then
      dref := coalesce(nullif(l ->> 'prazo', '')::date, nullif(l ->> 'data', '')::date);
      if dref is not null then
        select * into c from custas x
         where digitos(x.numero_cnj) = dig and x.origem in ('gestao_planilha', 'formulario', 'planilha')
           and (case when aba = 'formulario' then x.planilha_form_id is null and (x.planilha_gestao_id is not null or x.origem = 'gestao_planilha')
                     else x.planilha_gestao_id is null and (x.planilha_form_id is not null or x.origem = 'formulario') end)
           and abs(coalesce(x.prazo_fatal, x.pago_em, x.criado_em::date) - dref) <= 10
         order by abs(coalesce(x.prazo_fatal, x.pago_em, x.criado_em::date) - dref), x.criado_em
         limit 1;
        achou := found;
      end if;
    end if;

    if not achou then
      insert into custas (numero_cnj, processo_id, escritorio_id, parte, descricao, valor, prazo_fatal, status, guia_path,
                          comprovante_path, pago_em, observacao, origem, tipo, planilha_form_id, planilha_gestao_id, planilha_sinc_em, criado_em)
      values (num, pid, esc, nullif(l ->> 'parte', ''), coalesce(nullif(trim(l ->> 'descricao'), ''), 'Custa'), v,
              nullif(l ->> 'prazo', '')::date,
              case when aba = 'gestao' then status_planilha(l ->> 'status', l ->> 'obs') else 'solicitada' end,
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
        status = status_planilha(l ->> 'status', l ->> 'obs'),
        guia_path = coalesce(guia_path, nullif(l ->> 'guia', '')), comprovante_path = coalesce(nullif(l ->> 'comprovante', ''), comprovante_path),
        pago_em = case when status_planilha(l ->> 'status', l ->> 'obs') = 'paga'
                       then coalesce(nullif(l ->> 'pago_em', '')::date, pago_em) end,
        observacao = nullif(l ->> 'obs', '')
      where id = c.id
        and (planilha_gestao_id is distinct from lid or numero_cnj is distinct from coalesce(num, numero_cnj) or processo_id is distinct from coalesce(pid, processo_id)
             or valor <> v or status <> status_planilha(l ->> 'status', l ->> 'obs') or prazo_fatal is distinct from coalesce(nullif(l ->> 'prazo', '')::date, prazo_fatal)
             or comprovante_path is distinct from coalesce(nullif(l ->> 'comprovante', ''), comprovante_path)
             or observacao is distinct from nullif(l ->> 'obs', '') or descricao is distinct from coalesce(nullif(trim(l ->> 'descricao'), ''), descricao)
             or (status_planilha(l ->> 'status', l ->> 'obs') = 'paga' and pago_em is distinct from coalesce(nullif(l ->> 'pago_em', '')::date, pago_em)));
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
end $function$;
revoke all on function custas_planilha(text, jsonb) from public;
grant execute on function custas_planilha(text, jsonb) to anon, authenticated;

-- 2. Junta os pedidos que ficaram separados: a custa da Gestão herda a linha do formulário (e o link da guia), e o pedido solto sai.
do $$
declare f custas; g custas; n int := 0;
begin
  for f in select * from custas
            where planilha_form_id is not null and planilha_gestao_id is null and status = 'solicitada'
              and length(digitos(numero_cnj)) = 20
            order by criado_em loop
    select * into g from custas x
     where digitos(x.numero_cnj) = digitos(f.numero_cnj) and x.planilha_gestao_id is not null and x.planilha_form_id is null
       and abs(coalesce(x.prazo_fatal, x.pago_em, x.criado_em::date) - coalesce(f.prazo_fatal, f.criado_em::date)) <= 10
     order by abs(coalesce(x.prazo_fatal, x.pago_em, x.criado_em::date) - coalesce(f.prazo_fatal, f.criado_em::date)), x.criado_em
     limit 1;
    continue when not found;
    delete from custas where id = f.id;
    update custas set planilha_form_id = f.planilha_form_id,
                      guia_path = case when coalesce(f.guia_path, '') ~ '^https://' then f.guia_path else coalesce(guia_path, f.guia_path) end,
                      processo_id = coalesce(processo_id, f.processo_id), escritorio_id = coalesce(escritorio_id, f.escritorio_id)
     where id = g.id;
    n := n + 1;
  end loop;
  raise notice 'custas da planilha juntadas: %', n;
end $$;

-- 3. A primeira sincronização (17/12) deu a data do dia às custas "Pago" que não têm data de pagamento na planilha
--    (as linhas antigas, de julho). Volta para sem data; as que têm data na planilha recebem a data certa
--    na próxima sincronização, em até 15 minutos.
update custas set pago_em = null
 where planilha_gestao_id is not null and status = 'paga' and pago_em >= date '2026-12-17';
