-- Auditoria enxuta:
--  - guarda só os campos que mudaram (antes/depois), não a linha inteira;
--  - ignora a "contabilidade" dos robôs (carimbos de consulta, valores recalculados, último acesso), que não é decisão de ninguém;
--  - índices do Banco Central deixam de ser auditados (chegam todo dia, sempre iguais).
create or replace function auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rid text; a jsonb; d jsonb; k text;
  ignorar text[] := array['atualizado_em','datajud_consultado_em','djen_consultado_em','ultimo_andamento_em','ultimo_andamento',
                          'valor_atualizado','memoria_calculo','valor_atualizado_em','ultimo_acesso','alertado_em','enviado_em','lida_em','modelo'];
begin
  a := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  d := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  rid := coalesce(coalesce(d, a) ->> 'id', coalesce(d, a) ->> 'chave', coalesce(d, a) ->> 'email', '');
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(d) loop
      if k = any(ignorar) or (a -> k) is not distinct from (d -> k) then a := a - k; d := d - k; end if;
    end loop;
    if d = '{}'::jsonb then return new; end if;   -- nada que importe mudou
  end if;
  insert into auditoria (tabela, registro_id, acao, antes, depois, usuario_id, papel)
  values (tg_table_name, rid, lower(tg_op), a, d, auth.uid(), (select papel from perfis where id = auth.uid()));
  return coalesce(new, old);
end $$;

drop trigger if exists t_auditoria on indices_mensais;

-- Limpa o ruído gerado hoje pela carga e pelos robôs antes deste ajuste (alterações sem usuário em processos e índices).
delete from auditoria where usuario_id is null and tabela in ('processos', 'indices_mensais') and acao = 'update';
delete from auditoria where tabela = 'perfis' and acao = 'update'
  and (depois - 'ultimo_acesso') = (antes - 'ultimo_acesso');
