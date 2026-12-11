-- Perfis de acesso simplificados: Administrador, Jurídico, Escritório e Visualizador.
-- Diretoria e Financeiro saem. A aprovação de acordo fora da alçada (POL-142) fica com o Administrador.
update papeis set nome = 'Visualizador', descricao = 'Só consulta: vê tudo, não altera nada.' where papel = 'leitura';
update papeis set descricao = 'Gerencia usuários, convites e configurações. Vê e faz tudo, inclusive aprovar acordo fora da alçada.' where papel = 'admin';
update papeis set descricao = 'Opera o contencioso: processos, prazos, publicações, demandas, acordos, custas e dívidas.' where papel = 'juridico';
-- quem estiver (ou estiver convidado) como diretoria/financeiro vira visualizador; ajuste depois em Acessos se precisar
update perfis set papel = 'leitura' where papel in ('diretoria', 'financeiro');
update convites set papel = 'leitura' where papel in ('diretoria', 'financeiro');
delete from permissoes where papel in ('diretoria', 'financeiro');
delete from papeis where papel in ('diretoria', 'financeiro');
-- jurídico também fecha o mês e mexe em dívidas e parcelas (antes era do financeiro)
insert into permissoes values ('juridico', 'fechamentos', 'escrever'), ('juridico', 'dividas', 'escrever'), ('juridico', 'acordo_parcelas', 'escrever')
on conflict do nothing;
