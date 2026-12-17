# Custas: ligar a planilha "Controle de Custas" ao Vulp Jus

## Como fica o dia a dia

Ninguém muda a forma de trabalhar:

1. O escritório pede a guia pelo **formulário**, como hoje. A resposta cai na aba "Respostas ao formulário 2".
2. O financeiro copia para a aba **"Gestão de Custas"** e muda o **Status**: Pendente, Lançado no Bimer ou Pago, como hoje.
3. **O Vulp Jus se atualiza sozinho.** Um script dentro da própria planilha manda as linhas para o sistema:
   - na hora em que o formulário é enviado;
   - na hora em que alguém edita a planilha;
   - e a cada 15 minutos, por garantia.

No sistema, cada custa aparece na **aba Custas do processo**, já somada com as dos processos vinculados, e na tela **Custas**:

| No sistema | Quer dizer |
|---|---|
| Solicitada | O escritório pediu pelo formulário, mas a linha ainda não está na Gestão de Custas |
| Pendente | Está na Gestão de Custas, com status Pendente (ou em branco) |
| Lançado no Bimer | Status "Lançado no Bimer" na Gestão |
| Pago | Status "Pago" na Gestão, com a data de pagamento |

Quem manda no status é a planilha. No sistema, o status, o valor e o pagamento dessas custas ficam travados. Para mudar, mude na planilha.

As linhas sem número de processo, ou com um processo que não está no sistema, aparecem no filtro **"Sem processo no sistema"** da tela Custas.
O menu **Vulp Jus > Ver última sincronização**, na planilha, também lista essas linhas.

## Como as linhas se amarram

O script cria uma coluna **"ID Vulp Jus"** no fim de cada aba e a esconde. Cada linha ganha um código, e é ele que liga a linha à custa do sistema.

- **Não apague nem edite essa coluna.** Ordenar, filtrar e mudar linhas de lugar não tem problema.
- Na primeira sincronização, a linha é ligada à custa que já veio na carga inicial com o mesmo processo e o mesmo valor. Assim nada fica duplicado.
- Quando o financeiro copia um pedido do formulário para a Gestão, o sistema junta os dois pelo processo e pelo valor.
  Na planilha atual isso juntou 78 dos 83 pedidos. Os outros 5 ficam como "Solicitada" até aparecerem na Gestão.

## Instalação (uma vez, uns 10 minutos)

Precisa de alguém com acesso de edição à planilha (Rodrigo ou Micaelly) e de alguém com acesso ao Supabase (Rafaela).

### No Supabase (Rafaela)

1. Gere o segredo da planilha. No **SQL Editor**, rode:
   ```sql
   select encode(extensions.gen_random_bytes(24), 'hex');
   ```
2. Guarde o segredo no cofre. Troque `<segredo>` pelo valor gerado:
   ```sql
   select vault.create_secret('<segredo>', 'planilha_custas_segredo');
   ```
3. Passe para quem vai instalar o script, por um canal seguro:
   - o endereço do Supabase (`https://<ref>.supabase.co`);
   - a chave **publicável** (a mesma do `app/config.js`);
   - o segredo.

### Na planilha (Rodrigo, Micaelly ou Rafaela)

A planilha já tem uma automação própria (`automatizarCustas`: copia o formulário para a Gestão, acha o comprovante no Drive, marca Pago e manda o e-mail). **Ela continua como está.** O script do Vulp Jus entra num arquivo separado, ao lado dela.

1. Abra a planilha **Controle de Custas**. Vá em **Extensões > Apps Script**.
2. **Não apague nada.** No painel da esquerda, ao lado de "Arquivos", clique em **+ > Script** e dê o nome `VulpJus`.
3. Apague só o conteúdo de exemplo desse arquivo novo (`function myFunction() {}`), cole todo o conteúdo de `scripts/planilha-custas.gs` e salve (ícone de disquete).
4. Na barra de cima do editor, escolha a função **vjConfigurar** e clique em **Executar**.
5. O Google pede autorização. Escolha a conta e clique em **Permitir**. Se aparecer "O Google não verificou este app", clique em **Avançado > Acessar (não seguro)**: é o script da própria planilha.
6. Volte para a aba da planilha: as perguntas aparecem lá. Informe:
   - o endereço do Supabase;
   - a chave publicável;
   - o segredo.
7. No fim, aparece o resumo da primeira sincronização: quantas linhas leu, quantas atualizou e quais ficaram sem processo. A partir daí a planilha tem o menu **Vulp Jus** (aparece ao abrir a planilha).

O que o script do Vulp Jus faz e não faz junto com a automação:
- só lê a planilha; não muda status, comprovante, e-mail nem o "Sim" que a automação marca;
- o "Pago" que a automação marca sozinha (ao achar o comprovante no Drive) chega ao sistema em até 15 minutos;
- a coluna escondida "ID Vulp Jus" fica depois das colunas da automação: na Gestão, na coluna N (L é o e-mail do solicitante e M, o aviso de e-mail enviado); nas respostas, na coluna M;
- no Configurar, só os gatilhos do Vulp Jus são trocados; os da automação ficam como estão.

Os gatilhos ficam em nome de quem instalou. Se essa pessoa sair da empresa, outra pessoa refaz os passos 4 a 6.

## Se algo der errado

| Sintoma | O que fazer |
|---|---|
| "Segredo da planilha inválido" | O segredo do passo 4 não bate com o do cofre. Refaça **Configurar** |
| A custa não aparece no processo | Confira o número do processo na planilha. Se estiver certo, o processo ainda não está no sistema: cadastre-o |
| Pedido feito por engano ("ERRO SOLIC.") | O sistema já trata como cancelada a linha com "ERRO SOLIC.", "CUSTA JÁ PAGA" ou "duplicado" na Observação, mesmo com Status Pago. Para deixar claro na planilha, acrescente "Cancelado" às opções da coluna Status (Dados > Validação de dados) |
| Quer ver quando rodou | No Supabase: `select * from execucoes where job = 'custas_planilha' order by id desc limit 5;` |
