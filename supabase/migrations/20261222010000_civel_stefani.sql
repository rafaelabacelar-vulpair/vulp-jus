-- Cível pela numeração CNJ (regra da Micaelly, 22/12/2026): segmento 8 (8.01 a 8.27, Tribunais de Justiça)
-- é de responsabilidade da Stefani. Exceções são ajustadas à mão na ficha e não são sobrescritas depois.
-- O escritório padrão fica em parametros.escritorio_civel (id do escritório): para mudar, basta trocar o valor.

insert into parametros (chave, valor)
select 'escritorio_civel', to_jsonb(id::text) from escritorios
 where regexp_replace(trim(nome), '\s+', ' ', 'g') ilike 'Stefani Leandro Cruz'
 order by ativo desc, criado_em limit 1
on conflict (chave) do update set valor = excluded.valor;

-- Processo novo: completa pelo número CNJ. Trabalhista como antes; cível sem escritório vai para o padrão.
-- O polo do cível NÃO é presumido: continua "a revisar" até alguém classificar.
create or replace function processos_padrao() returns trigger
language plpgsql security definer set search_path = public as $$
declare d text := regexp_replace(coalesce(new.numero_cnj, ''), '\D', '', 'g');
begin
  if new.segmento is null and length(d) = 20 then
    new.segmento := substr(d, 14, 1)::smallint;
    new.tribunal := substr(d, 15, 2)::smallint;
    new.ano_distribuicao := coalesce(new.ano_distribuicao, substr(d, 10, 4)::smallint);
  end if;
  if new.segmento = 5 then
    if new.tribunal_sigla is null then
      new.tribunal_sigla := case when new.tribunal = 0 then 'TST' else 'TRT' || new.tribunal end;
    end if;
    if new.polo = 'revisar' then new.polo := 'passivo'; end if;
    if new.escritorio_id is null then
      select escritorio_id into new.escritorio_id from processos
       where segmento = 5 and escritorio_id is not null group by escritorio_id order by count(*) desc limit 1;
    end if;
  elsif new.segmento = 8 and new.escritorio_id is null then
    select e.id into new.escritorio_id from parametros p join escritorios e on e.id::text = p.valor #>> '{}'
     where p.chave = 'escritorio_civel' and e.ativo;
  end if;
  return new;
end $$;
revoke all on function processos_padrao() from public, anon, authenticated;

-- Carteira atual: cíveis sem escritório ou no jurídico interno. Quem já está com outro escritório não muda.
-- Os prazos abertos acompanham (t_processos_escritorio_prazos).
update processos p set escritorio_id = e.id
  from parametros c join escritorios e on e.id::text = c.valor #>> '{}'
 where c.chave = 'escritorio_civel'
   and (p.segmento = 8 or (p.segmento is null and length(p.numero_digitos) = 20 and substr(p.numero_digitos, 14, 1) = '8'))
   and (p.escritorio_id is null or p.escritorio_id in (select id from escritorios where nome = 'Jurídico interno Vulp Air'));
