# Migração do EVO para o sistema próprio da franquia — mapa do que depende do EVO

Primeiro passo do plano de migração. Este documento lista **tudo** o que hoje lê ou grava no
EVO (robô, painel, Python do agendamento e SoFIA) e serve de **lista do que o sistema novo
precisa oferecer**. Nada no código mudou com ele.

Levantamento feito no código em 03/12/2026; rotas do Fitily conferidas na especificação OpenAPI
em 08/12/2026 (seção "Conferido na especificação" e seção 2.7). Ao mexer em algo que toca o EVO,
atualize aqui.

## O plano combinado (resumo)

- Uma camada única **"fonte de gestão"** no lugar das chamadas diretas ao EVO.
- Um **interruptor por loja**; todas começam em **EVO**.
- O conector do sistema novo fica **desligado** até a loja piloto.
- Virada **loja por loja**, com **volta simples para o EVO** se algo der errado.

## O sistema novo

| Item | Situação |
|---|---|
| Nome | **Fitily** — sistema em `https://app.slimfitbrasil.com.br` |
| Quem desenvolve | Logos Tech |
| API e documentação | Sim: API REST em `https://api.fitily.com.br`, especificação OpenAPI 3.1 em `/v1/integrations/openapi.json` (**lida em 08/12/2026**: versão 1.0.0, 12 rotas; cópia em `docs/migracao-evo/fitily-openapi.json`). Documento recebido: "API de Integração Fitily — SlimFit", versão **03/12/2026** (a primeira foi a de 17/11/2026; o que mudou está no fim desta seção) |
| O que cobre (fase 1) | Alunas com contratos e trancamentos, aulas experimentais, vendas, cancelamentos, resumo do dia, link de assinatura, leads, grade com vagas, agendamento de experimental e **mensalidades (pagas, em aberto e vencidas)** |
| O que fica para a fase 2 | **Link** de pagamento (boleto, Pix, cartão, com Stone/Pagar.me), bloqueio do app, webhooks, cancelar experimental sem remarcar |
| Ambiente de teste | Em preparação pelo desenvolvedor: vai mandar credenciais de uma unidade com dados fictícios. A especificação lista um servidor `dev` em `https://fitily-api-dev.fly.dev` (❓ é ele o ambiente de teste?) |
| Quando começa | **Todas as lojas perdem o EVO em ~40 dias** (por volta de 17/01/2027). O **Park Sul** já começou a migração: roda o EVO e o Fitily juntos e o EVO dele será **desligado em ~20 dias** (por volta de 28/12/2026). Informado pelo dono em 08/12/2026. A chave da API do Park Sul já foi criada. Até lá: modo comparação (lê os dois e mostra as diferenças) e virada para o Fitily. Depois disso não há volta para o EVO nessa loja |
| Loja piloto | **Park Sul** (decisão do dono, 08/12/2026) |

Pontos da API do Fitily que importam para o desenho:
- **Uma chave por unidade** (`ffk_...`), enviada como `Authorization: Bearer`. Lago Sul 1 e 2 têm uma chave cada. A chave é segredo do `.env`, como as do EVO (DAD-01).
- **Limite de 5 pedidos por segundo** por chave (picos de 10). É bem mais folgado que os cerca de 40 por minuto do EVO (EVO-04).
- Sem webhooks na fase 1: o robô continua **lendo de tempos em tempos**.
- Períodos `from`/`to` de **no máximo 62 dias** por pedido.
- Os ids do Fitily são novos, mas quem veio do EVO traz o id antigo (`evoId`). Isso serve de **tabela de-para**.
- **Não devolve** CPF, endereço, dados de pagamento nem observações de trancamento.

O que mudou da versão de 17/11 para a de 03/12:
- **Nova rota `GET /charges`**: mensalidades pela data de vencimento, cada uma `paid` (com
  `paidAt` e forma de pagamento), `pending` (vence hoje ou depois) ou `overdue` (vencida e não
  paga). `?status=overdue` sem período traz **todas as vencidas até hoje**. Parcelas de contrato
  cancelado não aparecem. Atende C37 e C38 e parte de C41. O **link** de pagamento continua na
  fase 2.
- O **link de assinatura** passa a valer **72 horas** (antes 24 h).
- O resto ficou igual: grade de até 14 dias, nascimento obrigatório para agendar, sem busca por
  e-mail ou CPF. As perguntas que seguem abertas estão na seção 8.

## Conferido na especificação (08/12/2026)

A especificação foi baixada de `https://api.fitily.com.br/v1/integrations/openapi.json` (o
endereço foi liberado no ambiente do Claude) e bate com o PDF de 03/12. Sem chave, a API
responde 401, como esperado. As 12 rotas:

| Rota | Para quê | Campos que vamos usar |
|---|---|---|
| `GET /students?status=&limit=&cursor=` | alunas com contratos e trancamentos (páginas de até 200) | `id`, `evoId`, `name`, `phoneE164`, `birthDate`, `personStatus`, `lastAttendanceDate`, `contracts[]` (`contractId`, `evoId`, `planName`, `priceCents`, `startDate`, `endDate`, `renewalOf`, `signedAt`, `cancelledAt`, `cancelledEarly`, `cancellationReason`, `acceptance.status`), `suspensions[]` (`startDate`, `endDate`, `reason`) |
| `GET /trials?from=&to=` | experimentais do período (até 62 dias) | `bookingId`, `sessionId`, `date`, `startTime`, `classTypeCode`, `instructorName`, `status` (`booked`, `attended`, `no_show`, `cancelled`), `person` (`id`, `evoId`, `name`, `phoneE164`, `kind`), `converted` |
| `GET /sales?from=&to=` | contratos assinados no período | `person`, `planName`, `priceCents`, `signedAt`, `startDate`, `isRenewal` |
| `GET /cancellations?from=&to=` | contratos cancelados no período | `person`, `planName`, `cancelledAt`, `reason` |
| `GET /charges?from=&to=&status=` | mensalidades por vencimento | `summary` (totais), `items[]` (`contractId`, `person`, `installment`, `dueDate`, `amountCents`, `status`, `paidAt`, `paymentMethod`) |
| `GET /daily-summary?date=` | o resumo do dia da gerente | `reposicoes[]` (com `teacherName`, `viaCredit` e as **turmas fixas** da aluna em `usualFixedClasses`), `trials.attended[]`, `trials.noShow[]`, `trials.upcomingTomorrow` (só o número), `contractsClosed[]`, `contractsCancelled[]`, `suspensionsStarting[]`, `suspensionsActiveCount` |
| `GET /schedule?from=&to=` | aulas com vagas (até 14 dias) | `sessionId`, `scheduleId`, `date`, `startTime`, `endTime`, `classTypeCode`, `classTypeName`, `instructorName`, `capacity`, `freeSeats`, `started`, `bookable` |
| `GET /contacts?phone=` | quem é o telefone na unidade | `kind` (`lead`, `aluna`, `ex_aluna`, `none`), `id`, `name`, `status`, `personStatus` |
| `GET /lead-sources` | origens de lead da rede | `id`, `label` |
| `POST /leads` | cadastrar lead (ou devolver a aberta do mesmo telefone) | envia `name`, `phone`, `email`, `birthDate`, `leadSourceId`; volta `leadId`, `reused` |
| `POST /trial-bookings` | agendar (ou remarcar) a experimental | envia `sessionId` + `leadId` **ou** `lead{...}`, e `notes` (opcional); volta `leadReused`, `replacedPrevious`, `booking` (com `instructorId` e `instructorName`) |
| `POST /contracts/{contractId}/acceptance-link` | link novo de assinatura (72 h; cancela o anterior) | volta `url`, `expiresAt` |

**Conferido com a chave real do Park Sul (08/12/2026, só leitura, só estrutura e contagens):**
- Todas as rotas de leitura respondem (200) e com os campos da especificação. A chave fica
  guardada no ambiente do Claude (formulário seguro), nunca no chat nem no Git.
- **Circuito = `classTypeCode` `CIRCUITO`** ("Circuito Slim", 25 vagas); aula comum = `SLIMFIT`
  (8 vagas). 32 aulas em 7 dias.
- Origens de lead: Migração EVO, Google, Instagram, Indicação, Passou na frente. **Não há**
  origem para SoFIA, formulário ou Express (pedir ao desenvolvedor ou escolher entre essas).
- `/students`: 225 pessoas (21 `ativa`, 204 `ex_aluna`), todas com telefone e nascimento,
  todas vindas do EVO (`evoKind=member`). ❓ **21 ativas parece pouco**: conferir com o EVO do
  Park Sul (o modo comparação mostra a diferença).
- Contratos: assinatura `not_required` (616) ou `not_requested` (17); nenhum `pending`, nenhum
  `renewalOf` preenchido ainda. `lastAttendanceDate` vazio em parte das alunas.
- `/charges`: 26 mensalidades nos últimos 30 dias e próximos 10 (20 vencidas, 6 a vencer),
  todas de planos "GRUPO 1".
- `/trials`, `/sales`, `/cancellations` e `/daily-summary` **vazios** nos últimos 30 dias: o
  dia a dia do Park Sul ainda não passa pelo Fitily. Sem exemplos reais desses formatos ainda.
- **A migração dos dados do Park Sul para o Fitily ainda está em andamento** e termina no
  próximo sábado (dono, 08/12/2026): os números baixos acima vêm disso. Conferir de novo depois.
- **Origem da lead no Fitily** (`leadSourceId`, obrigatório no cadastro) serve só aos relatórios
  do Fitily; a origem que o painel usa (funil, indicadores) continua no nosso sistema. O dono
  escolhe no painel qual origem do Fitily vale para SoFIA, formulário e Express, e pode trocar
  depois (decisão do dono, 08/12/2026).

O que a especificação mostra além do PDF:
- O `/schedule` **não** traz o id da professora nem quantas experimentais há na aula (como o
  desenvolvedor disse em 04/12). Mas a resposta do agendamento traz `instructorId`: o id existe
  no Fitily, só não sai na grade.
- O `/daily-summary` traz, para cada reposição do dia, as **turmas fixas** da aluna
  (`usualFixedClasses`). É um começo de C10, mas só para quem fez reposição naquele dia.
- O agendamento aceita `notes` (observação). Serve para marcar a origem ("SoFIA", "Express").
  **Não** usar para CPF (dado pessoal que o Fitily diz não guardar pela API).
- Os **códigos de erro de negócio** (`CAPACITY_FULL`, `ALREADY_BOOKED`,
  `CONTACT_NOT_A_LEAD`, `CONTRACT_ALREADY_ACCEPTED`…) estão no PDF, mas não na especificação, que
  só lista os genéricos. Pedir para incluir (pergunta 13).
- Não há rota para **cancelar** experimental, **lista de presença por aula**, **turmas fixas de
  todas as alunas**, **webhooks**, **link de pagamento** nem **bloqueio do app**, como já se sabia.

---

## 1. Como o sistema fala com o EVO hoje

Existem quatro caminhos. A troca precisa cobrir todos.

| Caminho | Onde fica | Exemplos |
|---|---|---|
| **A. API oficial do EVO** (`evo-integracao-api.w12app.com.br`, usuário `EVO_DNS` + senha `EVO_TOKEN`) | Python `agendamento_evo/evo_agendamento/` e Node `pagamento/evo-api.js` | agendar experimental, grade de vagas, foto das alunas ativas, grade de fixas, financeiro, assinaturas, pagamento das professoras |
| **B. Tela do EVO pelo navegador** (puppeteer, login com 2FA) | `evo-scraper.js` e cada job do robô | confirmação, follow-up, no-show, aniversários, renovação, ausentes, cobrança, bloqueio do app, resumo do dia, Circuito |
| **C. Formulário (Flask)**, que por sua vez usa a API do EVO | `agendamento_evo/formulario_web/app.py` | SoFIA, Cadastro Express e formulário público agendam por ele |
| **D. Arquivos no servidor** gerados a partir do EVO | `Experimental/data/*.json` | o painel e vários jobs **não falam com o EVO**: leem o que outro job gravou |

O caminho D facilita a migração. Muitos jobs e telas só leem um arquivo, como
`alunas-ativas-historico.json` ou `experimentais-historico.json`. Se o sistema novo gravar o
**mesmo arquivo no mesmo formato**, essas partes continuam funcionando sem mudança (seção 5).

---

## 2. Lista do que o sistema novo precisa oferecer

Cada linha é uma **capacidade** de que o sistema depende. A coluna "Fitily" compara com o
documento recebido:

- ✅ coberto na fase 1
- ⚠️ coberto em parte, ou com diferença de regra
- ❌ não coberto
- 🕐 previsto para a fase 2
- 🔜 ainda não está na documentação, mas o dono garante que vai existir
- ❓ perguntar ao desenvolvedor

### 2.1 Alunas e contratos

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C01 | Lista de alunas com situação (ativa, trancada, a iniciar, ex-aluna) | foto das ativas 05:25, tags Aluna/Ex-aluna, SlimClub, indicadores | API `GET /api/v1/members` (paginado) + Segmentação "Aniversariantes" (navegador) | ✅ `GET /students` |
| C02 | Histórico de contratos de cada aluna: plano, início, fim, cancelamento, renovação na fila | ativas, boas-vindas, vence hoje, saída dos grupos, indicação, resumos, funil | API `members` / `members/{id}` → `memberships[]` | ✅ `contracts[]` com **todos** os contratos desde a primeira matrícula (vencidos, cancelados e renovações já vendidas), do mais recente para o mais antigo. A situação de hoje vem pronta em `personStatus` |
| C03 | Celular e nome completo | todos os envios | API `members/{id}` → `contacts[]`; tela (ficha da aluna) | ✅ `phoneE164` |
| C04 | Data de aniversário (dia/mês), inclusive de ex-alunas | aniversários 08:00 e 08:03, planilha 14:00, aniversariantes do mês | Segmentação "Aniversariantes" (navegador; regra EVO-02) | ✅ `birthDate` (filtro `status=ex_aluna` para ex-alunas) |
| C05 | Contratos que vencem numa data ou num mês | renovação 14:30 (D-7), contratos a vencer no mês (dia 28) | Segmentação "Vencimento de Contrato Semana…" com período personalizado | ✅ calculado a partir de `endDate` |
| C06 | Trancamentos (início, fim, motivo) | ausentes 10+ dias, sentimos sua falta, resumo do dia, vence hoje (ENV-08) | tela Gerencial › Suspensões | ✅ `suspensions[]` (atuais, futuros e últimos 90 dias). O motivo vem resumido (pessoal, atestado ou outro) |
| C07 | Última presença da aluna | ausentes 10+ dias, sentimos sua falta | tela CRM › Faltantes (evo3) | ✅ `lastAttendanceDate` |
| C08 | Contrato sem assinatura + link para assinar | lembrete de assinatura (seg/qua/sex) | API `members?status=1` → `signedTerms`, `contractSigningUrl` | ⚠️ `acceptance.status` + `POST /contracts/{id}/acceptance-link`. **Diferença:** cada link novo **cancela o anterior** e vale 72 h. Só gerar na hora de enviar, nunca na leitura |
| C09 | Valor do contrato (para TKM) | Grade › financeiro, Metas | API `GET /api/v1/sales?idMember` | ✅ `priceCents` |
| C10 | Turmas fixas de cada aluna (dia e horário) | grade de fixas (ocupação, presença, reposição), pagamento das professoras | API `activities/enrollment/member-enrollment` | 🔜 **vai existir** (decisão do dono, 03/12/2026). Hoje só aparece no `/daily-summary`, para quem fez reposição no dia (`usualFixedClasses`) |

### 2.2 Aula experimental

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C11 | Experimentais de um dia: nome, horário, professora, situação, celular | confirmação 08:30 e 15:30, follow-up 10:30 e 16:00, no-show 11:30 e 19:30 | tela Gerencial › Aula experimental (navegador) + clique no nome para o celular | ✅ `GET /trials` (`status`, `instructorName`, `phoneE164`) |
| C12 | Se a pessoa **fechou contrato** depois da experimental | follow-up (texto de aluna), funil, professoras, resumos | coluna "Nome do contrato" da tela | ✅ `converted` (a mesma regra do funil) |
| C13 | Histórico de experimentais (até 90 dias para trás e 7 à frente) | Indicadores › Professoras, Funil, Presença (tags), resumos | job 02:20 lê a tela dia por dia | ✅ `GET /trials` em blocos de até 62 dias |
| C14 | Grade com vagas (dia, horário, turma, vagas livres) | formulário, SoFIA, Cadastro Express | API `activities/schedule` + `schedule/detail` (via `push_slots.py`) | ✅ `GET /schedule` alcança **até 14 dias**, que passa a ser o padrão da franquia (decisão do dono, 03/12/2026) |
| C15 | Limite de experimentais por turma (AGE-03) | grade do formulário e da SoFIA | conta os leads na lista da turma (`schedule/detail`) | ⚠️ ainda não vem no `/schedule` (resposta do desenvolvedor, 04/12/2026). Por ora: contar no `/trials` do mesmo período, `status=booked`, agrupando por `sessionId`. O desenvolvedor ofereceu pôr a contagem direto no `/schedule`: pedido |
| C16 | Antecedência mínima para marcar (padrão 4 h) | grade, SoFIA | conta do Python | ✅ `bookable` (❓ a regra do Fitily é a mesma da loja?) |
| C17 | Separar SlimFit de Circuito Slim (grade e agendamento) | Cadastro Express (Circuito), formulário, limite por turma (só SlimFit) | ids de atividade e serviço no painel (AGE-07) | ✅ `classTypeCode` e `classTypeName` no `/schedule` e no `/trials` (confirmado em 04/12/2026). ❓ Qual é o código do Circuito Slim (`classTypeCode`)? Sai no ambiente de teste |
| C18 | Buscar quem é o telefone (lead, aluna, ex-aluna) | formulário, SoFIA, Express | API `GET /api/v1/prospects?phone=` | ✅ `GET /contacts?phone=` |
| C19 | Buscar por **e-mail e por CPF** (uma experimental por pessoa, AGE-01) | formulário público | API `prospects?email=` / `?document=` + `prospects/services` | ⚠️ o Fitily identifica a lead pelo telefone (ou e-mail); a rota de busca é só por telefone. ❓ CPF |
| C20 | Cadastrar lead (nome, celular, e-mail, nascimento, CPF, origem) | formulário, SoFIA, Express | API `POST/PATCH /api/v1/prospects` | ⚠️ `POST /leads`. Não fala de **CPF** (o formulário pede e valida). ❓ Aceita CPF? |
| C21 | Cadastro **novo** mesmo com o telefone já usado (mãe e filha; opção "novo" do Express) | Express, SoFIA (`acao_duplicado`, `forcar_novo`) | o Python pula a busca e cria outro prospect | ⚠️ não existe no Fitily. **Combinado com o desenvolvedor:** antes de agendar, chamar `GET /contacts?phone=`; se voltar uma pessoa com **outro nome**, não agenda pela API: pede o telefone da própria pessoa ou passa para a recepção. Se virar comum, o Fitily passa a diferenciar pelo nome |
| C22 | Agendar a experimental (lead + aula) | formulário, SoFIA, Express | API `POST /sales` (serviço R$ 0) + `POST /schedule/enroll` | ✅ `POST /trial-bookings` (um pedido só). **Diferença:** e-mail **e data de nascimento** são obrigatórios. Hoje a SoFIA exige só o e-mail (ver seção 7) |
| C23 | Remarcar experimental | SoFIA (`remarcar_experimental`) | `change-status` 2 na antiga + `enroll` na nova | ✅ agendar de novo (`replacedPrevious: true`) |
| C24 | **Desmarcar** experimental sem remarcar | SoFIA (`desmarcar_experimental`) | `POST /schedule/enroll/change-status` (status 2) | ❌ "em definição"; por ora a recepção cancela |
| C25 | Erros claros: lotada (com alternativas), horário passado, já agendada, contato é aluna | formulário, SoFIA, Express | o Python adivinha pelo texto em inglês do erro | ✅ códigos (`CAPACITY_FULL`, `PAST_DATE`, `ALREADY_BOOKED`, `CONTACT_NOT_A_LEAD`…) no PDF; a especificação ainda não lista esses códigos (pergunta 13). As alternativas saem do `/schedule` |
| C26 | Desmarcar aula FREE marcada com 2+ dias (AGE-04) | job FREE (a cada 6 h) | API `change-status` 2 (por `run_free_antecedencia.py`) | ✅ **não é necessário**: no Fitily a aula do plano só abre 24 h antes. Nas lojas no Fitily o job fica desligado |

### 2.3 Aluna contratada falando com a SoFIA — **fora do escopo por ora**

Decisão do dono (03/12/2026): a SoFIA **não vai atender aluna** por enquanto. Estes itens não
precisam existir no Fitily.

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C27 | Próximas aulas da aluna | SoFIA `consultar_agenda_aluna` | rotas `/api/aluna/buscar` e `/agenda` (**não existem neste repositório**, achado R19) | ❌ |
| C28 | Contrato da aluna (plano, validade, trancamento, reposições) | SoFIA `consultar_contrato_aluna` | rota `/api/aluna/contrato` (idem) | ⚠️ dá para montar com o `/students`; reposições não aparecem |
| C29 | Turmas de um dia com vagas | SoFIA `turmas_do_dia` | rota `/api/aluna/turmas` (idem) | ✅ `/schedule` |
| C30 | Remarcar aula de aluna (reposição) | SoFIA `remarcar_aula` | rota `/api/aluna/remarcar` (idem) | ❌ |

### 2.4 Gerencial e resumos

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C31 | Contratos vendidos num dia ou período | resumo do dia 19:45 | tela Gerencial › Vendas (evo3) | ✅ `GET /sales` |
| C32 | Rescisões num dia ou período, com motivo | resumo do dia | tela Gerencial › Cancelamentos (evo3) | ✅ `GET /cancellations` |
| C33 | Reposições feitas no dia | resumo do dia | tela Grade › Horários, turma por turma (selo "R") | ✅ dentro do `GET /daily-summary` |
| C34 | Experimentais agendadas para amanhã | resumo do dia | tela de experimentais | ✅ `/trials` ou `/daily-summary` |
| C35 | Lista de presença de cada turma (quem veio, faltou, reposição; aluna ou lead) | grade de fixas 05:40 (ocupação, presença, por professora), pagamento das professoras | API `activities/schedule/detail` | 🔜 **vai existir** (decisão do dono, 03/12/2026: o Fitily será feito para informar; é princípio da franquia). Falta a rota ou o campo aparecer na documentação |
| C36 | Grade da semana com professora (incluindo o Circuito de sábado) | aviso do Circuito (qua/sex 16:15), grade de fixas, pagamento | tela Grade › Horários; API `activities/schedule` (`instructor`, `instructorId`) | ⚠️ `instructorName` no `/schedule` ✅ (basta para o Circuito e para o áudio da professora). O **id** da professora ainda não vem: o pagamento das professoras precisa dele (nome pode repetir ou mudar). Pedido |

### 2.5 Financeiro e cobrança

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C37 | Recebíveis do mês (valor, pago, data, situação) | Grade › financeiro, Metas (faturamento, inadimplência) | API `GET /api/v1/receivables` | ✅ `GET /charges?from=&to=` (`amountCents`, `status`, `paidAt`, `paymentMethod`). ❓ "Cartão a cair" (pago no cartão, dinheiro ainda não caiu) não aparece: vale como pago? |
| C38 | Quem está em débito, com valor e vencimento | cobrança 10:20 (regular e "vence hoje") | Segmentação "Com débito" + Boletos (evo3) + saldo devedor (navegador) | ✅ `GET /charges?status=overdue` (vencidas); "vence hoje" = `status=pending` com `from` e `to` iguais a hoje. Sem o link (C39) |
| C39 | Link de cobrança ou boleto | cobrança | botão "Enviar cobrança" (só gera o link, EVO-03) / `urlBoleto` | 🕐 fase 2 (Stone/Pagar.me) |
| C40 | Bloquear e liberar o app da aluna (COB-03) | bloqueio do app (dentro da cobrança) | tela "Área do aluno": EXCLUIR / CRIAR ACESSO | 🕐 fase 2 |
| C41 | Contratos com parcelas (forma de pagamento, competência) | pagamento das professoras (só Bueno) | API `GET /api/v3/membermembership` | ⚠️ as parcelas vêm no `/charges` (`contractId`, `installment`, `dueDate`, `paidAt`, `paymentMethod`). O pagamento das professoras continua dependendo de C10 e C35 |

### 2.6 Outros

| # | Capacidade | Quem usa | No EVO hoje | Fitily |
|---|---|---|---|---|
| C42 | Link para abrir a ficha da pessoa no sistema | painel (Funil, botão "EVO ↗") | `EVO_LINK_URL` + `#/app/<rede>/<unidade>/clientes/cadastro/{id}//perfil` | **não precisa**: nas lojas no Fitily o botão some (decisão do dono, 03/12/2026: o foco é a SoFIA e o robô) |
| C43 | Id estável da pessoa para cruzar com os contatos | `contatos.json` (`idEvo`), planilha do Google ("ID EVO"), histórico de ativas | `idMember` do EVO | ⚠️ ids novos + `evoId` nos migrados. É preciso guardar os dois durante a transição |
| C44 | Origens de lead | formulário, SoFIA | campo `notes` do prospect | ✅ `GET /lead-sources` → `leadSourceId` no cadastro. Falta combinar qual origem é a SoFIA, o formulário e o Express |
| C45 | Login de robô (usuário, senha, 2FA) | todos os jobs de navegador | EVO-01, EVO-05 | ✅ **some**: o Fitily usa só a chave da API |

### Resumo

- **Dá para virar já na fase 1:** foto das ativas, tags Aluna/Ex-aluna, aniversários, renovação,
  vence hoje, saída dos grupos, boas-vindas e indicação, ausentes e sentimos sua falta,
  confirmação, follow-up, no-show, histórico de experimentais, presença (tags), resumo do dia,
  resumos semanal e mensal, assinaturas (com a mudança do link), agendamento e remarcação de
  experimental, grade de vagas (até 14 dias), planilha do Google, faturamento e inadimplência
  (Grade › financeiro e Metas).
- **Já confirmado na grade (04/12):** tipo de aula e nome da professora (C17, C36).
- **Vai existir, falta aparecer na documentação** (garantido pelo dono): contagem de
  experimentais e id da professora na grade (o desenvolvedor ofereceu incluir; até lá, a
  contagem sai do `/trials`), lista de presença por aula e turmas fixas por aluna
  (C10, C15, C35, C36). Com eles, a grade de fixas e o pagamento das professoras também
  passam para o Fitily.
- **Precisa de resposta do desenvolvedor antes:** C19 e C20 (CPF).
- **Dá para ler, mas não para agir até a fase 2:** a cobrança já sabe **quem deve** e **quanto**
  (`/charges`), mas ainda não tem o **link** para mandar. O bloqueio do app já sabe quem está
  atrasado, mas ainda não consegue bloquear (decisões na seção 7).
- **Fica no EVO ou desligado até sair no Fitily:** pagamento das professoras e grade de fixas
  (até a lista de presença e as turmas fixas chegarem) e desmarcar experimental pela SoFIA.
  As ferramentas de aluna da SoFIA (C27 a C30) saíram do escopo.

> Consequência para o interruptor: a primeira loja no Fitily vai ter, por um tempo, partes
> **sem fonte**: link de cobrança, bloqueio do app, grade de fixas e pagamento das professoras (estes dois até a lista de presença e as turmas fixas saírem). O interruptor precisa
> poder ser **por área** (ex.: "alunas e experimental = Fitily; cobrança = desligada"), não só
> um "EVO ou Fitily" para a loja inteira. Decisão do dono.

### 2.7 Mapa por rotina: EVO hoje × rota no Fitily

O que cada rotina vai chamar quando a loja estiver no Fitily (Park Sul primeiro). Rotina com ❌
fica **desligada** na loja Fitily até a rota existir; com ⚠️ funciona com a diferença anotada.

**Robô (jobs agendados)**

| Rotina | Hoje no EVO | No Fitily | Situação |
|---|---|---|---|
| Foto das alunas ativas (05:25) | API `members`, `members/{id}` | `GET /students?status=all` (todas as páginas) → grava o mesmo `alunas-ativas-historico.json` | ✅ |
| Tags Aluna/Ex-aluna + planilha (14:00) | Segmentação "Aniversariantes" | `GET /students` (`personStatus`, `birthDate`, `phoneE164`) | ✅ |
| Aniversariantes (08:00) e do mês (dia 28) | Segmentação "Aniversariantes" | `GET /students?status=ativa` → `birthDate` | ✅ a trava EVO-02 vira conferência simples |
| Aniversário de ex-alunas (08:03) | Segmentação com status Inativos | `GET /students?status=ex_aluna` | ✅ |
| Renovação D-7 (14:30) e contratos a vencer no mês (dia 28) | Segmentação "Vencimento de Contrato…" | `GET /students?status=ativa` → `endDate` do contrato vigente, sem renovação vendida (contrato com `startDate` futuro) | ✅ e já tira as trancadas (`personStatus`), o que resolve o R20 |
| Vence hoje, boas-vindas, indicação, saída dos grupos | foto das ativas | a mesma foto, vinda do `/students` | ✅ |
| Ausentes 10+ dias e sentimos sua falta (segunda) | CRM › Faltantes + Suspensões | `GET /students` → `lastAttendanceDate`, `suspensions[]`, `personStatus=trancada` | ✅ |
| Contrato sem assinatura (seg/qua/sex) | API `members` (`signedTerms`, `contractSigningUrl`) | `GET /students` → `acceptance.status=pending`; link por `POST /contracts/{id}/acceptance-link` **só na hora de enviar** | ✅ link de 72 h; `not_requested` = não cobrar |
| Confirmação (08:30 e 15:30) | tela de experimentais + ficha | `GET /trials` (hoje e amanhã), `status=booked`, `phoneE164`, `instructorName` | ✅ |
| Follow-up pós-aula (10:30 e 16:00) | tela de experimentais (ontem) | `GET /trials` (ontem), `status=attended`, `converted` | ✅ |
| No-show (11:30 e 19:30) | tela de experimentais (hoje) | `GET /trials` (hoje), `status=no_show` | ⚠️ depende de a recepção fechar a chamada no Fitily a tempo |
| Histórico de experimentais (02:20) e presença → tags (sábado) | tela, dia por dia | `GET /trials` em blocos de até 62 dias | ✅ uma chamada no lugar de dezenas de telas |
| Resumo do dia (19:45) | várias telas | `GET /daily-summary` + `GET /trials` de amanhã (o resumo só traz o **número** de agendadas de amanhã; os nomes vêm do `/trials`) | ✅ |
| Resumos semanal e mensal | arquivos (foto + histórico) | os mesmos arquivos | ✅ |
| Circuito (qua e sex, 16:15) | tela Grade › Horários | `GET /schedule` do sábado, aula do tipo Circuito, `instructorName` | ✅ falta saber o código do Circuito |
| Grade de vagas → formulário (de 30 em 30 min) | API `schedule` + `schedule/detail` | `GET /schedule` (`freeSeats`, `bookable`) + contagem de experimentais por `GET /trials` (`booked`, por `sessionId`) para a AGE-03 | ⚠️ até 14 dias (já é o padrão); contagem em 2 leituras até o campo sair no `/schedule` |
| Desmarcar FREE (a cada 6 h) | API `change-status` | não precisa: a aula do plano só abre 24 h antes | ✅ job **desligado** na loja Fitily |
| Cobrança regular e "vence hoje" (10:20) | Segmentação "Com débito" + Boletos + saldo devedor | `GET /charges?status=overdue` (regular: `dueDate` há X+ dias) e `GET /charges?status=pending&from=hoje&to=hoje` | ⚠️ sem link: mensagem sem link (decisão do dono, 03/12) |
| Bloqueio do app (10:20) | ficha › Área do aluno | — | ❌ fase 2 → desligado |
| Grade de fixas (05:40): ocupação e presença | API `schedule/detail`, `member-enrollment` | — | ❌ falta lista de presença e turmas fixas → desligado |
| Grade › financeiro e Metas (TKM, faturamento, inadimplência) | API `sales`, `receivables` | `GET /students` (`priceCents`) + `GET /charges` | ✅ (❓ cartão a cair) |
| Pagamento das professoras | API | — | ❌ só existe no Bueno; não afeta o Park Sul |

**Agendamento (formulário, SoFIA, Cadastro Express)**

| Rotina | Hoje no EVO | No Fitily | Situação |
|---|---|---|---|
| Grade da SoFIA, do Express e do formulário | `/api/slots` (grade empurrada pelo robô) | a mesma grade, vinda do `/schedule` | ⚠️ como a grade de vagas acima |
| Formulário público (`/api/book`) | `prospects` (e-mail, telefone, CPF) + `sales` + `enroll` | `GET /contacts?phone=` + `POST /trial-bookings` com `lead{...}` | ⚠️ "uma experimental por pessoa" (AGE-01) só pelo telefone; CPF não vai |
| SoFIA, Express e Conversas (`/api/book-sofia`) | `prospects` + `sales` + `enroll` | `GET /contacts?phone=` (outro nome no telefone → recepção) + `POST /trial-bookings` | ⚠️ nascimento obrigatório; sem "cadastro novo" no mesmo telefone |
| Remarcar experimental (SoFIA) | `change-status` + `enroll` | `POST /trial-bookings` de novo (`replacedPrevious=true`) | ✅ |
| Desmarcar experimental (SoFIA) | `change-status` | — | ❌ passa para a recepção |
| Origem do lead | campo `notes` | `GET /lead-sources` → `leadSourceId` | ✅ falta o de-para das origens |

**Painel e configuração**

| Item | Hoje | Na loja Fitily |
|---|---|---|
| Indicadores (Ativas, Professoras, Funil, Metas, Formulário) | arquivos vindos do EVO | os mesmos arquivos, vindos do Fitily: nada muda na tela |
| Botão "EVO ↗" | link da ficha no EVO | some (decisão do dono, 03/12) |
| Cadastro Express → ids de atividade e serviço (AGE-07) | `slimfit-evo.json`, `circuito-servico.txt` | não se aplica: o Fitily agenda pelo `sessionId` da aula |
| Credenciais e 2FA do EVO | e-mail, senha, chave do autenticador | **chave da API do Fitily** da loja (`ffk_…`, criada pela gerente em Ferramentas → Integrações, leitura e escrita), só no `.env` |
| Leitura pelo navegador (puppeteer, login, segmentos) | todos os jobs de tela | não existe mais na loja Fitily |

---

## 3. Mapa detalhado por parte

### 3.1 Robô — jobs agendados (`Experimental/src/scheduler.js`)

Horários padrão de `config.js`; o painel muda em `data/horarios.json`. "Desl." = começa desligado.

| Job | Horário | Como lê o EVO | O que lê | Grava no EVO? | Arquivo gerado | Cap. |
|---|---|---|---|---|---|---|
| Foto das alunas ativas (`run_ativas_foto.py`) | 05:25 | API `members`, `members/{id}` | situação, contratos, nome, celular | não | `alunas-ativas-historico.json` | C01–C03 |
| Grade de fixas (`run_grade_fixas.py`) | 05:40 | API `schedule`, `schedule/detail`, `member-enrollment` + financeiro (`members`, `sales`, `receivables`) | turmas, presença, fixas, TKM, faturamento | não | `grade-fixas*.json`, `grade-financeiro.json`, `grade-enroll.json` | C09, C10, C35–C37 |
| Histórico de experimentais | 02:20 | tela de experimentais, dia a dia | nome, hora, professora, situação, contrato | não | `experimentais-historico.json` | C11–C13 |
| Pagamento das professoras (só Bueno) | 03:43 | API `schedule`, `schedule/detail`, `v3/membermembership`, `members`, `member-enrollment` | aulas, professora (`instructorId`), presença, contratos, parcelas | não | `data/pagamento/*.json` | C10, C35, C36, C41 |
| Grade de vagas → formulário (`push_slots.py`) | a cada 30 min das 7h às 21h; 22h, 1h, 4h | API `schedule` + `schedule/detail` | turmas, ocupação, experimentais por turma | não | envia ao formulário (`slots_pushed.json` lá) | C14–C17 |
| FREE com antecedência (`run_free_antecedencia.py`) | a cada 6 h (minuto 2) | API `schedule`, `detail`, `members/{id}` | quem do FREE marcou com 2+ dias | **sim: desmarca** (AGE-04) | aviso no grupo | C26 |
| Confirmação de hoje / amanhã | 08:30 / 15:30 | tela de experimentais + ficha | agendadas, celular | não | — | C11 |
| Follow-up pós-aula | 10:30 e 16:00 | tela de experimentais (ontem) | presentes, professora, contrato | não | `followups-enviados.json` | C11, C12 |
| No-show | 11:30 e 19:30 | tela de experimentais (hoje) | faltas, celular | não | `followups-enviados.json` | C11 |
| Presença → tags (comparecimento) | sábado 16:00 | tela de experimentais (7 dias atrás e 7 à frente) | situação, celular | não | tags em `contatos.json` | C11, C13 |
| Aniversariantes (grupos) | 08:00 | Segmentação "Aniversariantes" | aniversário, celular, id | não | `aniversariantes-envios.json` | C04 |
| Aniversário de ex-alunas | 08:03 | Segmentação "Aniversariantes" com status Inativos | idem | não | `aniversario-ex-envios.json` | C04 |
| Planilha + tags Aluna/Ex-aluna | 14:00 | Segmentação "Aniversariantes" (mês = todos) | todas as ativas: id, nome, aniversário, celular | não | planilha do Google, `contatos.json`, `auto-tag-ultimo.json` | C01, C04 |
| Aniversariantes do mês (equipe) | dia 28, 05:30 | idem | aniversários | não | — | C04 |
| Renovação (D-7) | 14:30 | Segmentação "Vencimento de Contrato Semana…" | vencimento exato, celular | não | — | C05 |
| Contratos a vencer no mês (equipe) | dia 28, 09:07 | idem, mês inteiro | nome, vencimento | não | — | C05 |
| Ausentes 10+ dias (equipe) | segunda 06:10 | CRM › Faltantes (evo3) + Suspensões | última presença, contrato, trancamentos | não | — | C06, C07 |
| Sentimos sua falta (desl.) | segunda 10:37 | idem + foto das ativas | idem | não | `sentimos-falta.json` | C06, C07 |
| Cobrança regular e "vence hoje" | 10:20 | Segmentação "Com débito", Boletos (evo3), perfil, saldo devedor | débitos, valor, vencimento, link | **gera o link** "Enviar cobrança" (EVO-03) | `cobranca-outbox.jsonl` → a SoFIA envia | C38, C39 |
| Bloqueio do app (dentro da cobrança) | 10:20 | ficha › Área do aluno | login do app | **sim: exclui e recria o acesso** (COB-03) | `bloqueio-app-estado.json` | C40 |
| Assinaturas (desl.) | seg/qua/sex 10:43 | API `members?status=1`, `v2/members/{id}` | `signedTerms`, link, celular | não | `assinaturas-pendentes.json` | C08 |
| Boas-vindas / Indicação (desl.) | 10:07 / 11:22 | foto das ativas + API `members` (link de assinatura) | contratos novos | não | `boas-vindas.json` | C02, C08 |
| Vence hoje (desl.) | 09:17 | foto das ativas | fim do contrato, fila, trancada | não | `vence-hoje.json` | C02, C06 |
| Saída dos grupos (desl.) | 09:47 | foto das ativas | contrato vencido, rescisão | não | `saidas-grupos.json` | C02 |
| Circuito (convocação / lembrete) | qua e sex 16:15 | tela Grade › Horários (semana) | professora e horário do Circuito de sábado | não | `circuito.json` | C36 |
| Resumo do dia | 19:45 | experimentais, Grade › Horários (reposições), Vendas, Cancelamentos, Suspensões | presenças, reposições, contratos, rescisões, trancadas, agendadas de amanhã | não | — | C31–C34, C06 |
| Resumo semanal / mensal | sex 16:30 / dia do painel | foto das ativas + histórico de experimentais (o mensal pode refazer a foto) | — | não | `resumo-*.json`, `resumo-mensal.png` | C01, C13 |

Jobs que **não** tocam o EVO: confirmação sem resposta, encerramentos (leem só a foto das
ativas), retomada da SoFIA, envios agendados, presentes por tempo de casa, puxar
confirmações, indicadores e agendamentos do formulário.

### 3.2 Agendamento em Python e formulário (`Experimental/src/agendamento_evo/`)

| Função / rota | Endpoints do EVO | Grava no EVO | Quem chama |
|---|---|---|---|
| `book_experimental` (`orchestrator.py`) | `service`, `prospects` (GET/POST/PATCH/PUT), `schedule`, `schedule/detail`, **`POST sales`**, **`POST schedule/enroll`** | lead, venda do serviço R$ 0, matrícula na turma | `/api/book`, `/api/book-sofia`, fluxo antigo ZEE |
| `available_slots` | `schedule` (por semana) + `schedule/detail` (por turma) | — | `push_slots.py`, `slots_circuito.py`, `/api/slots` |
| `count_experimentais` (AGE-03) | `schedule/detail` | — | grade e agendamento |
| `list_alternatives` (AGE-05) | `schedule` | — | turma lotada |
| `atividades_do_servico` (Circuito) | `service`, `activities` | — | `slots_circuito.py` |
| `free_antecedencia.varrer` (AGE-04) | `schedule`, `detail`, `members/{id}` | **`change-status` 2** | job FREE |
| `montar_grade` + `carregar_financeiro` | `schedule`, `detail`, `member-enrollment`, `members`, `members/{id}`, `sales`, `receivables` | — | grade de fixas |
| `run_ativas_foto.py` | `members` (paginado), `members/{id}` | — | foto 05:25, painel, resumo mensal |
| `run_agendamento.py services` | `activities`, `service` | — | instalação de loja (descobrir ids) |
| `POST /api/book` (formulário público) | `prospects` (e-mail, telefone, CPF), `prospects/services` (AGE-01) + `book_experimental` | sim | site |
| `POST /api/book-sofia` | `prospects` (por telefone) + `book_experimental` | sim | SoFIA, Express, Conversas |
| `POST /api/desmarcar-experimental` | `prospects`, `schedule`, `detail`, **`change-status` 2** | sim | SoFIA |
| `POST /api/remarcar-experimental` | idem + **`enroll`** na nova (volta com `change-status` 0 se falhar) | sim | SoFIA |
| `GET /api/diag-evo` (exige `SOFIA_TOKEN`) | `schedule` | — | diagnóstico |
| `/api/slots`, `/api/slots/push`, `/api/outbox/*`, `/api/ind/*`, `/api/bookings/*` | nenhum (só repassam dados já lidos) | — | robô e formulário |

Os `diag_*.py` e `testar_*.py` são diagnósticos manuais: só leem e não entram na migração.
`zee_client.py` é o cliente da ZEE (CRM antigo), não do EVO.

### 3.3 Painel

O painel **quase não fala com o EVO direto**: lê os arquivos da seção 5 ou pede um job ao robô
(`data/rodar-job.json`).

| Tela | De onde vem o dado do EVO | Grava no EVO? |
|---|---|---|
| Indicadores › Grade (ocupação, presença, TKM, recebimentos) | `grade-fixas*.json`; botões rodam `run_grade_fixas.py` | não |
| Indicadores › Alunas ativas, Conferência da tag | `alunas-ativas-historico.json`; botão roda `run_ativas_foto.py` | não |
| Indicadores › Professoras, Funil (+ link "EVO ↗") | `experimentais-historico.json`, foto das ativas, `contatos.json` (`idEvo`) | não |
| Indicadores › Formulário | `bookings.json` (coluna "Cadastro no EVO") | não |
| Metas | foto da grade e do financeiro, foto das ativas | não |
| Pagamento dos professores (Bueno) | `data/pagamento/*.json`; botão pede o job | não |
| Saúde (cartão "EVO — login / 2FA", grade do formulário) | `evo-2fa-pedido.json`, `evo-login-recusado.json`, `/api/slots` | não |
| WhatsApp › Cadastro Express, Conversas › 📅 Agendar | grade: `/api/slots` (Circuito: `slots_circuito.py`); agendar: fila `sofia-agendar-inbox.jsonl` → `/api/book-sofia` | **sim** (lead + experimental) |
| WhatsApp › Cadastro Express › ids do EVO (só admin) | grava `slimfit-evo.json`, `circuito-servico.txt`, `grade-dias.txt` (AGE-07, AGE-08) | configuração |
| WhatsApp › Configuração › 2FA e chave do autenticador | `EVO_TOTP_SECRET` no `.env`, `evo-2fa-codigo.json` | não |
| SoFIA › Credenciais da unidade | `EVO_EMAIL` / `EVO_PASSWORD` no `.env` | não |
| SoFIA › Máx. experimentais por turma, antecedência | `sofia-exp-limite.txt`, `sofia-antecedencia-horas.txt` | configuração |
| WhatsApp › Cobrança, bloqueio do app, FREE | configurações dos jobs | **sim, pelo robô** |
| WhatsApp › Assinaturas › Atualizar | API do EVO direto do painel (`assinaturas.atualizarPendentes`) | não |
| Tags › Auto-tag, Presença da experimental | pedem os jobs `planilha` e `comparecimento` | não |
| Perfis › 🏪 Nova loja | pede link, `EVO_DNS`, `EVO_TOKEN`, login, atividade e serviço; confere os 3 segmentos do EVO (NOV-03) | não |
| SlimClub | tag "0. Aluna" (vinda do EVO pela auto-tag) | não |

### 3.4 SoFIA (`ChatBot/`)

A SoFIA **não fala com o EVO direto**: tudo passa pelo formulário (Flask) com o `SOFIA_TOKEN`.

| Ferramenta / função | Rota chamada | Grava no EVO? | Cap. |
|---|---|---|---|
| Saber se é aluna, ex-aluna ou lead | **não consulta o EVO**: lê as tags em `contatos.json` (vindas da auto-tag) | — | C01 |
| `verificar_disponibilidade`, `consultar_vaga` | `GET /api/slots?days=30` | não | C14–C16 |
| `solicitar_agendamento` | `POST /api/book-sofia` | **sim** | C18, C20–C22 |
| `remarcar_experimental` | `POST /api/remarcar-experimental` | **sim** | C23 |
| `desmarcar_experimental` | `POST /api/desmarcar-experimental` | **sim** | C24 |
| `chamar_recepcao` (aluna pede remarcação, aulas, contrato, reposição) | nenhuma: avisa a recepção e manda o link do WhatsApp dela (SOF-17). As antigas ferramentas de aluna, que chamavam `/api/aluna/*`, saíram | não | — |
| Fila do painel (Express e Conversas) | `sofia-agendar-inbox.jsonl` → `/api/book-sofia` | **sim** | C22 |
| Envio da cobrança | lê `cobranca-outbox.jsonl` (gerado pelo robô) | não | C38, C39 |

Se o EVO falhar: sem grade, a SoFIA não nega horário (`indisponivel_checar`). Erro 5xx no
agendamento é tentado de novo e depois passa para a secretária. Erro 409 vira "lotada" (com
alternativas) ou "cadastro duplicado".

---

## 4. Tudo o que **grava** no EVO (o mais delicado da troca)

| Ação | Onde | No Fitily |
|---|---|---|
| Cadastrar ou atualizar lead | Python (`get_or_create_prospect`, `update_prospect`) | `POST /leads` / dentro do `trial-bookings` |
| Vender o serviço da experimental (R$ 0) | Python (`create_sale`) | não existe: vai junto no `trial-bookings` |
| Matricular na turma (experimental e remarcação) | Python (`enroll_schedule`) | `POST /trial-bookings` |
| Desmarcar experimental (falta justificada) | Python (`change_session_status` 2) | ❌ fase 2 / em definição |
| Desmarcar aula FREE (AGE-04) | Python (`free_antecedencia`) | não é necessário |
| Gerar link de cobrança ("Enviar cobrança") | navegador (`inadimplentes.js`) | 🕐 fase 2 |
| Excluir e recriar login do app (COB-03) | navegador (`bloqueio-app.js`) | 🕐 fase 2 |
| Remarcar aula de aluna | saiu da SoFIA (SOF-17) | não precisa |
| Gerar link de assinatura (novo) | — (o EVO só lê o link fixo) | `POST acceptance-link` — **é uma escrita**: cancela o link anterior |

Na loja piloto, toda escrita precisa ir para **um sistema só**. Se a experimental for agendada
no Fitily, o EVO daquela loja não pode continuar recebendo agendamentos (pelo formulário, pela
SoFIA ou pelo Express) ao mesmo tempo. Isso dá exatamente o interruptor por loja.

---

## 5. Arquivos que fazem a ponte (o "contrato" interno)

Partes do sistema que leem só estes arquivos. Se o conector do Fitily gravar o mesmo formato,
elas não mudam. O `demo-dados.js` gera todos eles com dados fictícios e serve de modelo do
formato.

| Arquivo (`Experimental/data/`) | Quem gera hoje | Quem lê |
|---|---|---|
| `alunas-ativas-historico.json` (pessoas `n`, `nc`, `tel`, `iv`, `cs`, `c`, `t`, `f`, `fq`, `cv`; `ultimo.ids`; `dias`; `reconstruido`) | `run_ativas_foto.py` (05:25) | Ativas, Metas, resumos, boas-vindas, vence hoje, saída dos grupos, sentimos falta, encerramentos, auto-tag (Circuito), conferência da tag, professoras |
| `experimentais-historico.json` (`aulas{dia\|hora\|id: {prof, nome, status, contrato}}`) | job 02:20 e os jobs que leem a tela de experimentais | Professoras, Funil, resumos, áudio da professora |
| `grade-fixas*.json`, `grade-financeiro.json`, `grade-enroll.json` | `run_grade_fixas.py` (05:40) | Grade, Metas, financeiro |
| `contatos.json` (tags "0. Aluna"/"0. Ex Aluna", `idEvo`) | auto-tag (dentro da planilha, 14:00) | SoFIA (todas as decisões de aluna/lead), SlimClub, painel |
| `cobranca-outbox.jsonl` | cobrança (10:20) | SoFIA envia |
| `assinaturas-pendentes.json` | assinaturas | cartão do painel |
| `data/pagamento/*.json` | pagamento (03:43) | tela de pagamento |
| `slots_pushed.json` (no formulário) | `push_slots.py` | formulário, SoFIA, Express |

---

## 6. Configurações e segredos ligados ao EVO (só os nomes)

Viram, no sistema novo, uma chave por loja (algo como `FITILY_KEY`) e o interruptor.

- **API:** `EVO_BASE_URL`, `EVO_DNS`, `EVO_TOKEN`, `EVO_BRANCH_ID`, `EVO_TIMEOUT`, `PAGAMENTO_EVO_INTERVALO_MS`.
- **Navegador e login:** `EVO_URL`, `EVO_LOGIN_PATH`, `EVO_EXPERIMENTAL_PATH`, `EVO_EMAIL`, `EVO_PASSWORD`, `EVO_TOTP_SECRET`, `EVO_2FA_PAINEL`, `EVO_2FA_ESPERA_MS`, `EVO_FALTANTES_HASH`, `EVO_SUSPENSOES_HASH`, `EVO_LINK_URL`, `EVO_PROFILE_DIR`, `CHROMIUM_PATH`, `HEADLESS`.
- **Experimental:** `EVO_ACTIVITY`, `EVO_ACTIVITY_ID`, `EVO_SERVICE`, `EVO_SERVICE_ID`, `EVO_SERVICE_VALUE`, `EVO_PAYMENT`, `EVO_CIRCUITO_SERVICE_ID`, `CIRCUITO_SERVICO`, `EVO_MAX_EXPERIMENTAIS`, `EVO_DDI`, `EVO_GENDER`, `EXPERIMENTAL_IGNORAR_ATIVIDADES`, `FORM_DAYS`.
- **Regras:** `ATIVAS_IGNORAR_CONTRATOS`, `RENOVACAO_DIAS_ANTES`, `INADIMPLENTES_DIAS`, `INADIMPLENTES_BOLETO_JANELA`, `BLOQUEIO_APP_MAX`, `AUSENTES_DIAS`, `TRANC_LOOKBACK_DIAS`, `CIRCUITO_ATIVIDADE`.
- **Arquivos de configuração no painel:** `slimfit-evo.json`, `circuito-servico.txt`, `grade-dias.txt`, `sofia-exp-limite.txt`, `sofia-antecedencia-horas.txt`, `free-antecedencia*.{json,txt}`.
- **Coisas que só existem por causa do EVO e somem no Fitily:** os 3 segmentos salvos ("Aniversariantes", "Vencimento de Contrato Semana Atual", "Com débito"), o 2FA, a trava de login (EVO-01), o limite de 40 por minuto (EVO-04) e o escalonamento das lojas (`FORM_SLOTS_MINUTO`).

---

## 7. Diferenças de regra que pedem decisão do dono

1. **Data de nascimento obrigatória para agendar** (Fitily, regra do PAR-Q). Hoje a SoFIA e o
   Express pedem só nome, celular e e-mail. Na loja piloto, a SoFIA vai precisar **perguntar o
   nascimento**, e o prompt e a tela do Express mudam.
   **Decidido e construído na 2B**: a SoFIA pergunta o nascimento só quando o Fitily pedir
   (lead nova); o Express ganhou o campo "Nascimento" (opcional no EVO) (decisão do dono, 08/12/2026).
2. **Duas pessoas com o mesmo telefone** (mãe e filha): hoje dá para forçar um cadastro novo.
   No Fitily não. Combinado: se o telefone já é de outra pessoa (outro nome), a SoFIA pede o
   telefone da própria pessoa ou passa para a recepção; o Express mostra o aviso (C21).
   **Construído na 2B (FIT-06)**: nome diferente não marca; a SoFIA pede para falar com a
   recepção; o Express pergunta "mesma pessoa?" e, se for outra, explica que precisa do
   telefone dela. Conferido no Fitily de testes: sem essa trava, o Fitily trocava a aula da
   outra pessoa sem avisar.
3. **Uma experimental por pessoa** no formulário (AGE-01) hoje confere e-mail, telefone e CPF.
   O Fitily só busca por telefone (C19) e **não** recusa quem já fez experimental antes.
   **Decidido: o formulário continua pedindo o CPF, só para a nossa conferência**: o CPF não
   vai para o Fitily; o nosso sistema compara com quem já agendou pelo formulário antes (pega
   quem tenta de novo pelo formulário, não quem agendou pela recepção). Ajustar a AGE-01 quando
   o agendamento pelo Fitily for construído (decisão do dono, 08/12/2026).
   **Construído na 2B (FIT-06)**: confere o nosso log de agendamentos (formulário, SoFIA e
   Express: CPF, e-mail, telefone) e, pelo telefone, se o Fitily já tem a lead em experimental.
4. **Grade de 14 dias**: **decidido** — 14 dias passa a ser o padrão da franquia (decisão do
   dono, 03/12/2026). Hoje a AGE-08 deixa cada loja escolher de 1 a 30: ajustar a regra quando
   a camada "fonte de gestão" for construída.
5. **Link de assinatura** passa a ser gerado na hora (vale 72 h) e cancela o anterior: um
   lembrete reenviado invalida o link do lembrete passado (C08).
6. **FREE**: o job de desmarcar (AGE-04) deixa de existir nas lojas no Fitily, porque a regra
   de 24 h fica no próprio Fitily.
7. **Cancelar experimental pela SoFIA** (C24): até o Fitily definir, a SoFIA passa para a
   recepção. **Construído na 2B**: a SoFIA avisa o WhatsApp da recepção. Remarcar funciona
   (o Fitily troca a aula antiga pela nova).
8. **Interruptor por área ou só por loja** (fim da seção 2).
9. **Cobrança sem link** até a fase 2: na loja no Fitily, o robô já sabe quem deve. Três
   caminhos: (a) cobrança desligada até a fase 2; (b) mandar a mensagem **sem link**, pedindo
   para falar com a recepção; (c) a recepção manda o link à mão. Os textos atuais
   (`cobranca_*`) têm `{link}`. **Decidido: (b) por ora, sem link; o texto da mensagem será
   editado** (decisão do dono, 03/12/2026).

## 8. Perguntas para o desenvolvedor do Fitily

Situação em 03/12/2026 (respostas do desenvolvedor e decisões do dono):

| # | Pergunta | Situação |
|---|---|---|
| 1 | O `/students` traz todos os contratos antigos? (C02) | ✅ respondida: todos, do mais recente para o mais antigo. Trancamentos: só atuais, futuros e dos últimos 90 dias |
| 2 | O `/schedule` informa quantas experimentais há em cada aula, a professora (nome e id) e o tipo de aula? (C15, C17, C36) | ⚠️ em parte (04/12/2026): tipo e nome da professora ✅. Id da professora e contagem de experimentais ainda não; o desenvolvedor ofereceu incluir os dois no `/schedule` — pedir. Até lá, contagem pelo `/trials` |
| 3 | Dá para passar de 14 dias? (C14) | ✅ não precisa: 14 dias será o padrão da franquia |
| 4 | Busca por e-mail ou CPF; `POST /leads` aceita CPF? (C19, C20) | ⏳ o Fitily **não** recusa quem já fez experimental antes, "por enquanto" (dono, 08/12/2026). Sem CPF, a AGE-01 fica só no telefone. Dono pensa em tirar o CPF do formulário: decisão pendente |
| 5 | Duas pessoas com o mesmo telefone? (C21) | ✅ respondida: conferir com `/contacts?phone=` antes; outro nome → pedir o telefone da pessoa ou recepção |
| 6 | Lista de presença por aula e turmas fixas por aluna? (C10, C35) | 🔜 vai informar (decisão do dono: princípio da franquia). Falta sair na documentação |
| 7 | Recebíveis do mês (C37) | ✅ respondida (`/charges`) |
| 8 | Rotas para a aluna contratada (C27–C30) | ✅ não precisa: a SoFIA não atenderá aluna por ora |
| 9 | Link da ficha (C42) | ✅ não precisa: sem botão no painel |
| 10 | Ambiente de teste | ⏳ em preparação (credenciais e dados fictícios) |
| 11 | Webhooks assinados (fase 2) | ⏳ sem resposta |
| 12 | Pagamento no cartão que ainda não caiu aparece como `paid`? Há data de crédito? (C37) | ⏳ sem resposta |
| 13 | Incluir na especificação os **códigos de erro de negócio** (`CAPACITY_FULL`, `ALREADY_BOOKED`…), que hoje só estão no PDF (C25) | ⏳ nova (08/12) |
| 14 | O servidor `dev` da especificação (`fitily-api-dev.fly.dev`) é o ambiente de teste? Qual é o `classTypeCode` do Circuito Slim? E o de-para das origens de lead (SoFIA, formulário, Express)? | ⏳ nova (08/12) |

---

## 9. Achados deste levantamento

Registrados em `docs/rastreabilidade.md` → Achados:

- **R19** A SoFIA chamava 5 rotas `/api/aluna/*` que não existem no formulário deste repositório. **Resolvido**: as ferramentas de aluna saíram da SoFIA (regra SOF-17, decisão do dono de 03/12/2026); agora ela avisa a recepção e manda o link do WhatsApp da recepção.
- **R20** `renovar-contratos.js` não tira as trancadas (ENV-08) no código. Talvez o segmento do EVO já filtre; falta conferir.
- **R21** Código parado: `ChatBot/rota_book_sofia.py` (versão antiga de `/api/book-sofia`), `escala-professoras.js` e `listar-contratos-vencendo.js` não são usados. `FORM_SLOTS_BUDGET` e `FORM_EXP_TTL` são lidos do `.env`, mas o valor de lá é ignorado. A fila do Express marca `canal:'express'` também nos agendamentos feitos pela tela Conversas (`origem='painel'`).

---

## Etapa 2B — agendamento pelo Fitily (construído em 08/12/2026, desligado até a virada)

Arquivo novo `Experimental/src/agendamento_evo/evo_agendamento/fitily.py` (regra FIT-06). O
formulário, a SoFIA e o Express continuam chamando as mesmas rotas; quando a loja virar
(`VIRADA_LIBERADA` + `data/fonte-gestao.json` em `fitily`), a grade e a marcação vêm do Fitily.

Conferido no Fitily de testes (`fitily-api-dev.fly.dev`, unidade "Centro"):
- grade SlimFit e Circuito, com vagas e o limite de experimentais por turma (pelo `/trials`);
- lead nova marcada com e-mail, nascimento e a origem do canal;
- sem nascimento → o Fitily recusa ("Informe e-mail e data de nascimento para agendar");
- remarcar a mesma pessoa → o Fitily troca a aula antiga pela nova;
- mesmo telefone com outro nome → o nosso sistema **não** marca (o Fitily trocaria a aula dela);
- ex-aluna → não marca (o Fitily recusa ex-aluna em experimental; a recepção marca);
- horário sem turma → devolve os horários com vaga.

Para a virada: a chave de produção da loja precisa ter **permissão de gravação** (a do Park Sul tem, confirmado pelo dono em 08/12/2026) (o Fitily
recusa POST com chave só de leitura) e as **origens** de SoFIA, formulário e Express escolhidas
no painel.

## Etapa 2A — robô pelo Fitily (construído em 09/12/2026, desligado até a virada)

Regra FIT-07. `fonte-robo.js` escolhe o leitor (EVO ou Fitily) e cada job lê nas mesmas formas:
- experimentais (confirmação, follow-up, faltas, histórico, comparecimento): `fitily-scraper.js` (`/trials`);
- resumo do dia: `/daily-summary`; trancadas: `suspensions` de `/students`; Circuito de sábado: `/schedule`;
- aniversários, planilha/tags, renovação (do dia e do mês), ausentes: `fitily-alunas.js` (`/students`);
- foto das alunas ativas: `run_ativas_foto.py` com `fitily.membros_como_evo` (boas-vindas, indicação, vence hoje e saída dos grupos usam essa foto);
- cobrança: `fitily-cobranca.js` (`/charges`), toda como "saldo devedor" (sem link);
- contrato sem assinatura: `fitily-assinatura.js` — gera o link (`POST /contracts/{id}/acceptance-link`, que cancela o anterior) só para contrato novo depois da virada, uma vez, e reaproveita enquanto vale; link da recepção em aberto não é tocado (decisão do dono, 09/12/2026).

Não rodam na loja Fitily (sem rota de leitura ou só com gravação): boleto vence hoje (sem link),
bloqueio do app, antecedência do
FREE, grade de fixas (e os números que ela dá: ocupação, TKM, faturamento) e pagamento dos professores.
Grade do Circuito no Cadastro Express (`slots_circuito.py`): vem do Fitily (a conferência do serviço no EVO é pulada).

Conferido no Fitily de testes: experimentais, aniversários, renovação, ausentes/trancadas, cobrança,
foto das ativas e o ensaio (botão em Sistema de gestão).

## Virada e migração das experimentais (13/12/2026)

`VIRADA_LIBERADA` passou a `true` no `fonte-gestao.js` e no `fitily.py`: cada loja continua no EVO
até o admin apertar **Virar para o Fitily** no painel (FIT-02); o Guará é a primeira. Na virada, o
botão **Migrar as experimentais** (FIT-08) leva ao Fitily as experimentais futuras já marcadas no EVO,
a partir do histórico lido pelo robô e do nosso log de agendamentos; quem marcou direto no EVO tem telefone e e-mail lidos do cadastro do EVO (só leitura, `GET /api/v1/prospects?idProspect=` e `GET /api/v1/members/{id}`), na simulação antes da virada.

## 10. Próximo passo sugerido

Antes de escrever a camada "fonte de gestão":
1. Preencher **quando começa** (a loja piloto é o **Park Sul**).
2. Quando chegarem as credenciais do **ambiente de teste**: guardar como segredo (nunca no chat
   nem no Git, DAD-01) e conferir cada rota contra este mapa, com os dados fictícios. Se o
   teste for no servidor `dev`, liberar também `fitily-api-dev.fly.dev` no ambiente do Claude.
3. Mandar as **perguntas da seção 8** que seguem abertas ao desenvolvedor.
4. Decidir os itens da **seção 7**.

Com as respostas, o plano da camada: as funções que ela oferece serão as capacidades C01–C45;
a ordem de construção começa pelos arquivos da seção 5 (que mudam pouca coisa) e deixa o
agendamento por último.
