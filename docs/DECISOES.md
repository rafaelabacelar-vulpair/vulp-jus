# Decisões

## Tomadas

| Data | Decisão | Por quê |
|---|---|---|
| 11/12/2026 | Nome do sistema: **Vulp Jus** | Irmão do Vulp Flow |
| 11/12/2026 | Banco no Supabase, igual ao Vulp Flow | Mesma operação, login Google, RLS e storage prontos |
| 11/12/2026 | Tudo no GitHub + Supabase, sem servidor próprio | Robôs como Edge Function chamada pelo pg_cron com `x-region: sa-east-1` (São Paulo), por causa do bloqueio do DJEN a IPs de fora do Brasil |
| 11/12/2026 | Leitura das publicações com Gemini Flash-Lite | Mais barato para classificar textos curtos; Claude fica como alternativa e as regras como reserva |
| 11/12/2026 | A IA só sugere prazos; confirmação humana obrigatória | Erro de prazo tem custo alto; a captura ainda não foi validada contra o Astrea |
| 11/12/2026 | Cessão separa titular do crédito e risco | O crédito vai para a Cristina, mas sucumbência e condenações atingem a Vulp Air (Micaelly) |
| 11/12/2026 | Classificação do Astrea nas cobranças = chance de recuperação | No Astrea, "Remota" numa cobrança indica recuperação improvável, não perda |
| 14/12/2026 | Histórico de acordos vem da planilha "Recuperação de crédito judicial" do jurídico (abas 2024, 2025, 2026) | É o controle que já existe; reimportar atualiza os mesmos acordos pelo nome do devedor |
| 14/12/2026 | Acordo cumprido encerra o processo, que continua no sistema | Pedido da Fernanda: manter o histórico e o controle mesmo depois de quitado |
| 14/12/2026 | Toda parcela de acordo paga entra no valor recuperado | Uma fonte só para o indicador, venha a parcela da planilha ou do botão "Marcar paga" |
| 16/12/2026 | Todos os processos com escritórios terceirizados; o sistema é para acompanhar | Fernanda e Rafael |
| 16/12/2026 | Escritório vê e faz tudo nos processos atribuídos a ele (e vinculados), inclusive valores; não troca o responsável | Para acompanharem o processo inteiro. Anotações também ficam visíveis a eles |
| 16/12/2026 | Jurídico faz tudo menos Acessos e Configurações, e aprova acordo fora da alçada | Configurações só com o administrador |
| 16/12/2026 | Visualizador vê tudo, inclusive auditoria, sem alterar | Acompanhar sem agir |
| 16/12/2026 | Conversa em grupo por processo, com aviso no sistema e sem e-mail | Publicação, andamento, prazo ou custa vira cobrança com data de retorno. As demandas antigas foram para as conversas |
| 16/12/2026 | Status das custas vem da planilha "Controle de Custas" do financeiro (Apps Script) | O pedido continua no formulário e a planilha manda no status; no sistema o status fica travado |
| 16/12/2026 (reunião) | Escritório não vê Indicadores nem Escritórios; na publicação só dá ciência | O sistema é para o jurídico auditar os escritórios; prazo é obrigação contratual deles. O jurídico vê quem deu ciência e quando |
| 16/12/2026 (reunião) | Acordo à vista, com entrada + parcelas, ou parcelado | A entrada é a parcela 0; o acordo só fica cumprido com tudo pago |
| 16/12/2026 (reunião) | Risco lido pela posição: ré = chance de perda (provisão passiva); autora = chance de recuperação (contingência ativa) | Indicadores mostram as duas lado a lado |
| 16/12/2026 (reunião) | Recebimentos de processos e acordos da antiga dona (Cristina) ficam fora do balanço | Marcação no acordo e no recebimento, herdada do processo |
| 16/12/2026 (reunião) | Acordo sem processo entra e é ligado depois; execução e embargos do mesmo caso viram vinculados do processo do acordo | Linhas da planilha de acordos sem número; contar uma vez só nos indicadores |
| 23/12/2026 | Prazo confirmado fica na Agenda; um aviso só, na véspera | Pedido da Micaelly. Sem aviso no dia nem depois de vencido: o vencido aparece em vermelho na Agenda |
| 15/12/2026 | "Perda" como quarta opção da chance de recuperação (Vulp autora) | Pedido da Fernanda; o crédito perdido sai do total "A recuperar" do Painel |

## Em aberto (jurídico + financeiro)


- [ ] **Cessão à Cristina:** confirmar a regra acima e como a sucumbência entra no balanço (provisão ou só nota).
- [ ] **Remoto por idade:** o critério de 5 anos é da casa ou só ponto de partida? 2021 entra ou não? (parâmetro `remoto_ano_limite_entra`)
- [ ] **Base da provisão:** débito + multa (campo "Provisão" do Astrea) ou estimativa de perda por processo?
- [ ] **Quem aprova prognóstico** e com que periodicidade (mensal, no fechamento?).
- [ ] **Semana Santa:** hoje quarta, quinta e sexta não contam (padrão da Justiça Federal). Ajustar por tribunal na tabela `feriados`.
- [ ] **Captura de ações novas antes da citação:** contratar monitoramento por CNPJ (Judit, Escavador ou Codilo) ou ficar só com o DJEN?
- [ ] **Certificado digital da Colortel:** é A3 (token físico)? Para consulta autenticada automática seria preciso um A1.
- [x] **E-mail de envio:** Brevo (plano gratuito, remetente confirmado por link, sem DNS).
- [x] **Quem entra:** só por convite, inclusive e-mails @vulpair.com.br. Externos com qualquer e-mail.

- [ ] **Acordos sem processo:** a planilha de acordos não tem o número do processo. Na primeira importação o jurídico confere o processo de cada um; os que não estão no sistema precisam ser cadastrados antes (Processos > Novo processo).
- [ ] **Parcelas a vencer dos acordos:** são estimadas pelo valor da última parcela paga até o "Venc. Ultima parcela". Conferir os longos (Hospital Infantil 21 de Julho até 2031, Roberto Piagentini até 2029, Luiz Alberto Beig Imperador até 2030).

## Pendências técnicas

- [ ] Rodar o job `diagnostico` logo após o primeiro deploy: confirma se o DJEN aceita o IP de São Paulo do Supabase. Se não aceitar, usar um runner do GitHub numa máquina da empresa.

- [ ] Conferir nomes dos parâmetros da API do DJEN com o protótipo do Rafael (`apps/worker/src/jobs/djen.ts`).
- [ ] Cadastrar OABs a monitorar em `parametros.monitorar_oabs` (`[{"numero":"123456","uf":"RJ"}]`).
- [ ] Importar as 331 custas do PDF do Astrea (digitalizado: precisa de OCR).
- [ ] Tabela prática do TJSP como série em `indices_mensais`.
- [ ] App web (Next.js) a partir das telas do protótipo.
