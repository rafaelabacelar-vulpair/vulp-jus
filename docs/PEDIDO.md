# Pedido do jurídico × o que o Vulp Jus cobre

Pedido original da Fernanda (reunião de 09/12/2026) e situação em 11/12/2026.

| # | Pedido | Situação | Onde |
|---|---|---|---|
| 1 | Robô que capture todas as publicações do CNJ e do DEJT | **Coberto** pelo DJEN, que substituiu o DEJT para os atos do PJe trabalhista desde 01/08/2024. **Fica de fora:** pautas de julgamento e processos físicos trabalhistas, que continuam no DEJT | robô `djen` + leitura por IA |
| 1a | Usar o token e o login da Colortel | **Pendente.** O robô usa só APIs públicas. Processos em segredo de justiça e autos completos exigem certificado digital; se o token for A3 (físico), não roda na nuvem: precisa de um A1 | decisão em aberto |
| 2 | Atualizar valores de condenações, acordos e dívidas de clientes: índice do contrato ou da sentença, juros e multa | **Coberto** para processos e dívidas, com memória de cálculo. **Depende** de receber a planilha do financeiro (Rodrigo) para carregar as dívidas | robôs `indices` e `valores`; tabelas `processos` e `dividas` |
| 3 | Contingência | **Coberto:** prognóstico por processo, regra de remoto por idade, exposição por prognóstico e tribunal. Cessão à Cristina separando crédito e risco | painel, `v_painel` |
| 4 | Provisionamento | **Coberto:** provisão CPC 25 e fechamento mensal congelado para o financeiro | `fechamentos` |
| 5 | Comunicação com os terceiros dentro do sistema | **Coberto:** demandas com conversa por processo; os escritórios entram por convite e só veem o que é deles | `demandas`, `mensagens`, portal do escritório |
| 6 | Acompanhamento de despesas com custas | **Coberto:** pedido de guia pelo escritório, pagamento, comprovante, alerta de prazo fatal e total por mês. **Falta importar** as 331 custas do PDF do Astrea, que é digitalizado e precisa de OCR | `custas`, Storage |
| 7 | Alertas de prazos | **Coberto:** e-mail diário (prazos em até 5 dias úteis e publicações a revisar) e agenda em lista, calendário e quadro | robô `alertas` |
| 8 | Direcionar ações por e-mail ao escritório indicado pelo jurídico | **Coberto:** a demanda vai por e-mail ao escritório escolhido, com cópia para o jurídico | robô `demandas` |
| 9 | Ter ProJuris e eLaw como referência | **Pendente:** teste de 30 dias de um deles para comparar a captura (item da Rafaela) | |
| extra | Acordos pela POL-142 | **Coberto:** simulador por faixa, alçada, aprovação da diretoria fora da alçada e acompanhamento de parcelas | `acordos`, `acordo_parcelas` |
| extra | Perfis de acesso e segurança | **Coberto:** seis perfis, MFA obrigatório, convites, auditoria imutável | ver `README.md`, seção Segurança |
