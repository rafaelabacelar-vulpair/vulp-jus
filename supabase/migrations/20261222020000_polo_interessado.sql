-- Terceira interessada (pedido da Micaelly, 22/12/2026): recuperação judicial ou falência de um cliente.
-- A Vulp só acompanha, para avisar o crédito se for o caso. Não provisiona e não entra na contingência:
-- as visões de provisão e indicadores somam apenas polo 'passivo' ou 'ativo'.
alter type polo add value if not exists 'interessado' before 'revisar';
