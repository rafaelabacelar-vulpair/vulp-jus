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

## Pendências técnicas

- [ ] Rodar o job `diagnostico` logo após o primeiro deploy: confirma se o DJEN aceita o IP de São Paulo do Supabase. Se não aceitar, usar um runner do GitHub numa máquina da empresa.

- [ ] Conferir nomes dos parâmetros da API do DJEN com o protótipo do Rafael (`apps/worker/src/jobs/djen.ts`).
- [ ] Cadastrar OABs a monitorar em `parametros.monitorar_oabs` (`[{"numero":"123456","uf":"RJ"}]`).
- [ ] Importar as 331 custas do PDF do Astrea (digitalizado: precisa de OCR).
- [ ] Tabela prática do TJSP como série em `indices_mensais`.
- [ ] App web (Next.js) a partir das telas do protótipo.
