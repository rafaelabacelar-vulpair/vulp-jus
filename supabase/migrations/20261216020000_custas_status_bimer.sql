-- Etapas do financeiro na planilha "Controle de Custas": Pendente → Lançado no Bimer → Pago.
-- (Fica num arquivo só seu: o Postgres não deixa usar um valor novo de enum na mesma transação em que ele é criado.)
alter type status_custa add value if not exists 'lancada_bimer' after 'a_pagar';
