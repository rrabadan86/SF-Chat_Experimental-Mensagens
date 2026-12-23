---
paths:
  - "Experimental/src/painel-indicadores.js"
  - "Experimental/src/painel-metas.js"
  - "Experimental/src/metas.js"
  - "Experimental/src/ativas-dados.js"
  - "Experimental/src/agendou-registro.js"
  - "Experimental/src/indicadores.js"
  - "Experimental/src/dicionario-indicadores.js"
  - "Experimental/src/atendimento.js"
  - "Experimental/src/financeiro-resumo.js"
  - "Experimental/src/comparecimento.js"
  - "Experimental/src/contatos.js"
  - "Experimental/src/painel-automacao.js"
  - "Experimental/src/agendamento_evo/run_ativas_foto.py"
  - "Experimental/src/pagamento/**"
---

# Indicadores, metas e tags do funil

Todo número novo entra no Dicionário (`dicionario-indicadores.js`), com a conta e a fonte.
O resumo no WhatsApp e as telas usam os mesmos módulos (`ativas-dados.js`, `agendou-registro.js`), para os números baterem.

## Alunas ativas
- **IND-01** Ativa = contrato vigente; **trancada conta como ativa**; quem renova até **7 dias** depois do vencimento continua ativa (tolerância). (decisão do dono, 23/11/2026)

## Funil
- **IND-02** Agendamento é anotado **na hora** em `agendou-registro.js` (SoFIA, Formulário, Express), sem depender de etiqueta; o mesmo agendamento visto em vários lugares em até **2 h** conta uma vez. O canal é o de onde ele veio: **Cadastro Express conta como Express** (e não avisa a recepção) mesmo quando é a SoFIA que executa o agendamento; o botão **📅 Agendar dentro da conversa** conta como **SoFIA** (`canalDoAgendamento` em `sofia.ts`, `canalDoPedido` em `painel-automacao.js`). (decisão do dono, 09/12/2026)
- **IND-03** Comparecimento = fez ÷ (fez + faltou) — quem ainda vai fazer não entra.
- **IND-04** "Conversaram" = quem escreveu no período. Remarcação conta no período do **primeiro** agendamento.
- **IND-05** Quem tem "Conversas da SoFIA" também vê o Funil (`podeFunil`). (decisão do dono, 23/11/2026)

## Metas e mês
- **IND-06** O mês fecha no **dia 9** do mês seguinte (depois da tolerância de renovação) e a foto não muda mais; só um mês sem funil pode ser completado depois. (decisão do dono, 23/11/2026)
- **IND-07** Inadimplência = em atraso ÷ o que já venceu.

## Tags do funil
- **TAG-01** Entrar numa etapa do funil tira a etapa anterior; a tag que chega fica.
- **TAG-02** Presença semanal (sábado 16h): compareceu → "Fez aula"; faltou → "sem presença"; só mexe em quem está com a tag "Agendou". (decisão do dono, 23/11/2026)
- **TAG-03** "0. Aluna" = as ativas da segmentação do EVO (lida às 03:30), casadas pelo telefone, **menos quem é só de Circuito**; **VIP fica** com a tag (o relatório de Alunas ativas não conta VIP). Quem é "só Circuito": pela leitura das ativas (contratos pela API; quem conta no relatório nunca sai) e, sem ela, contrato com "Circuito" no nome (`auto-tag-alunas.soCircuito`). A diferença com o relatório aparece em Indicadores → Alunas ativas → Conferência (`conferencia-tag-aluna.js`, só leitura). (decisão do dono, 30/11/2026)
- **TAG-04** Loja nova sai com **Alunas / Ex-alunas automáticas ligada** ("0. Aluna" / "0. Ex Aluna"): a 1ª leitura das alunas ativas já cadastra as alunas nos Contatos com a tag. O instalador só cria `data/auto-tag-alunas.json` se ele ainda não existe — loja que já existe não muda. (decisão do dono, 30/11/2026)
- **TAG-05** Quem **comprou um contrato que ainda vai começar** (sem nenhum vigente; ex.: comprou no recesso para começar em janeiro) recebe "0. Aluna" **no dia da compra** — já pagou. A leitura do EVO separa essas pessoas em `compradas` (`run_ativas_foto.py`, com nome e celular); a leitura das 14h relê essa lista antes de etiquetar. Contrato cancelado antes de começar, aula experimental, diária e só Circuito não contam. O relatório de Alunas ativas só as conta quando o contrato começa. (decisão do dono, 22/12/2026)

## Pagamento dos professores (só no Bueno; `src/pagamento/`)
- **PAG-01** Sábado: a partir do mês escolhido em Regras ("Sábado por aula a partir de"), **cada aula de sábado paga R$ 35** (valor editável) **a quem deu aquela aula** — duas professoras no mesmo sábado, 35 cada; a mesma nas duas, 70 — inclusive em feriado ou aula vazia. Antes desse mês vale a diária antiga (R$ 70 por sábado para cada professor). (decisão do dono, 25/11/2026)
