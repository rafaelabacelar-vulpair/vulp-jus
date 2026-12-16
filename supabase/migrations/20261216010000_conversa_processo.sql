-- Conversa em grupo por processo (pedido de 15–16/12/2026: Rafael, Fernanda e Micaelly).
-- Cada processo tem uma conversa entre o jurídico da Vulp Air e as pessoas do escritório responsável.
-- Sem e-mail: o aviso de mensagem nova aparece no próprio sistema (sino, menu Conversas e a aba do processo).
-- Publicações, andamentos, prazos e custas podem ser mandados para a conversa ("viu isso? já fez?"),
-- com uma data de retorno opcional; a cobrança fica pendente até alguém marcar como resolvida.

alter table mensagens alter column demanda_id drop not null;
alter table mensagens alter column autor_id drop not null;   -- mensagens antigas sem autor e avisos do sistema
alter table mensagens
  add column if not exists processo_id uuid references processos(id) on delete cascade,
  add column if not exists tipo text not null default 'texto'
    check (tipo in ('texto', 'publicacao', 'andamento', 'prazo', 'custa', 'sistema')),
  add column if not exists ref_id text,          -- id do item mandado para a conversa
  add column if not exists ref_titulo text,      -- ex.: "Publicação de 12/12/2026 · Intimação"
  add column if not exists ref_texto text,       -- trecho do item, para ler sem sair da conversa
  add column if not exists retorno_ate date,     -- cobrança: até quando o escritório deve dar retorno
  add column if not exists resolvida_em timestamptz,
  add column if not exists resolvida_por uuid references perfis(id),
  add column if not exists autor_nome text,
  add column if not exists autor_org text,       -- "Vulp Air" ou o nome do escritório
  add column if not exists atualizado_em timestamptz not null default now();

-- Conversas antigas (por demanda) passam para o processo da demanda.
update mensagens m set processo_id = d.processo_id from demandas d where d.id = m.demanda_id and m.processo_id is null;

-- Demandas já enviadas entram na conversa do processo: o pedido (com a data de retorno) e a resposta.
insert into mensagens (processo_id, demanda_id, autor_id, texto, retorno_ate, resolvida_em, criado_em, atualizado_em)
select d.processo_id, d.id, d.criado_por, d.assunto || E'\n' || d.mensagem, d.responder_ate,
       case when d.status in ('respondida', 'concluida', 'cancelada') then coalesce(d.respondida_em, d.criado_em) end, d.criado_em, d.criado_em
  from demandas d
 where not exists (select 1 from mensagens m where m.demanda_id = d.id and m.criado_em = d.criado_em);
insert into mensagens (processo_id, demanda_id, autor_id, texto, criado_em, atualizado_em)
select d.processo_id, d.id, d.respondida_por, d.resposta, d.respondida_em, d.respondida_em
  from demandas d
 where d.resposta is not null and d.respondida_em is not null
   and not exists (select 1 from mensagens m where m.demanda_id = d.id and m.criado_em = d.respondida_em);

update mensagens m set autor_nome = p.nome,
       autor_org = case when p.papel = 'escritorio' then (select e.nome from escritorios e where e.id = p.escritorio_id) else 'Vulp Air' end
  from perfis p where p.id = m.autor_id and m.autor_nome is null;
update mensagens set autor_nome = 'Jurídico Vulp Air', autor_org = 'Vulp Air' where autor_nome is null;

alter table mensagens alter column processo_id set not null;
create index if not exists mensagens_processo on mensagens (processo_id, criado_em);
create index if not exists mensagens_atualizado on mensagens (atualizado_em);

-- Autor, nome e escritório saem da sessão (ninguém escreve em nome de outro).
-- Depois de enviada, a mensagem só muda para marcar a cobrança como resolvida (ou reabrir),
-- e o autor pode corrigir o próprio texto.
create or replace function mensagens_preparar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v perfis;
begin
  if tg_op = 'INSERT' then
    if new.processo_id is null and new.demanda_id is not null then
      select processo_id into new.processo_id from demandas where id = new.demanda_id;
    end if;
    if auth.uid() is not null then
      new.autor_id := auth.uid(); new.criado_em := now();
      new.resolvida_em := null; new.resolvida_por := null;
    end if;
    select * into v from perfis where id = new.autor_id;
    new.autor_nome := coalesce(v.nome, new.autor_nome, 'Jurídico Vulp Air');
    new.autor_org := case when v.papel = 'escritorio' then (select nome from escritorios where id = v.escritorio_id) else 'Vulp Air' end;
  elsif auth.uid() is not null then
    if new.processo_id <> old.processo_id or new.autor_id is distinct from old.autor_id or new.tipo <> old.tipo
       or new.ref_id is distinct from old.ref_id or new.ref_titulo is distinct from old.ref_titulo or new.ref_texto is distinct from old.ref_texto
       or new.criado_em <> old.criado_em or new.autor_nome is distinct from old.autor_nome or new.autor_org is distinct from old.autor_org then
      raise exception 'A mensagem enviada não pode ser alterada';
    end if;
    if (new.texto <> old.texto or new.retorno_ate is distinct from old.retorno_ate) and old.autor_id is distinct from auth.uid() then
      raise exception 'Só quem escreveu pode corrigir a mensagem';
    end if;
    if new.resolvida_em is distinct from old.resolvida_em then
      if new.resolvida_em is null then new.resolvida_por := null; else new.resolvida_em := now(); new.resolvida_por := auth.uid(); end if;
    end if;
  end if;
  new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists t_mensagens_preparar on mensagens;
create trigger t_mensagens_preparar before insert or update on mensagens for each row execute function mensagens_preparar();

-- Acesso: internos pela matriz (Visualizador lê, não escreve); escritório só nos processos dele.
drop policy if exists escritorio_mensagens_le on mensagens;
drop policy if exists escritorio_mensagens_envia on mensagens;
drop policy if exists interno_exclui on mensagens;   -- conversa não se apaga (fica como registro)
create policy escritorio_le on mensagens for select to authenticated using (processo_do_escritorio(processo_id));
create policy escritorio_envia on mensagens for insert to authenticated with check (processo_do_escritorio(processo_id));
create policy escritorio_altera on mensagens for update to authenticated using (processo_do_escritorio(processo_id)) with check (processo_do_escritorio(processo_id));

-- Até onde cada pessoa já leu cada conversa (para o aviso de mensagens novas).
create table if not exists conversas_lidas (
  perfil_id uuid not null default auth.uid() references perfis(id) on delete cascade,
  processo_id uuid not null references processos(id) on delete cascade,
  lido_em timestamptz not null default now(),
  primary key (perfil_id, processo_id)
);
alter table conversas_lidas enable row level security;
revoke all on conversas_lidas from anon;
grant select, insert, update, delete on conversas_lidas to authenticated;
create policy proprio on conversas_lidas for all to authenticated
  using (sessao_valida() and perfil_id = auth.uid()) with check (sessao_valida() and perfil_id = auth.uid());

-- Resumo das conversas que a pessoa enxerga: mensagens novas e cobranças em aberto.
create or replace view v_conversas with (security_invoker = true) as
select m.processo_id,
       count(*) as mensagens,
       max(m.criado_em) as ultima_em,
       count(*) filter (where m.criado_em > coalesce(l.lido_em, '-infinity') and m.autor_id is distinct from auth.uid()) as novas,
       count(*) filter (where m.retorno_ate is not null and m.resolvida_em is null) as cobrancas_abertas,
       count(*) filter (where m.retorno_ate < current_date and m.resolvida_em is null) as cobrancas_atrasadas
  from mensagens m
  left join conversas_lidas l on l.processo_id = m.processo_id and l.perfil_id = auth.uid()
 group by m.processo_id;
revoke all on v_conversas from anon;
grant select on v_conversas to authenticated;

-- Mensagem nova chega na hora para quem está com o sistema aberto (Supabase Realtime respeita o RLS).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'mensagens') then
    alter publication supabase_realtime add table mensagens;
  end if;
end $$;
