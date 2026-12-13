---
paths:
  - "Experimental/src/agendamento_evo/**"
  - "Experimental/src/evo-*.js"
  - "Experimental/src/suspensoes.js"
  - "Experimental/src/free-antecedencia*.js"
  - "Experimental/src/experimentais-hist.js"
  - "Experimental/src/historico-experimentais.js"
  - "ChatBot/rota_book_sofia.py"
  - "Experimental/src/fitily-*.js"
  - "Experimental/src/fonte-gestao.js"
  - "Experimental/src/painel-fitily.js"
---

# EVO e agendamento da aula experimental

Dois caminhos até o EVO: a **API** (Python, `agendamento_evo/evo_agendamento/`) e o
**navegador** (Node/puppeteer, `evo-scraper.js` e os jobs). O formulário público é o
Flask de `agendamento_evo/formulario_web/app.py`.

## O que o robô pode e não pode fazer no EVO
- **EVO-01** Login: na **primeira recusa de senha** o robô para de tentar (o EVO bloqueia o usuário). Volta quando o login é salvo de novo no painel ou depois de **6 h**. Todo login chama `require('./evo-login-estado').conferir()` antes de digitar. (decisão do dono para as 6 h, 23/11/2026)
- **EVO-02** Aniversário: a data vem da coluna **"Data de aniversário"** (dia/mês), nunca da última presença; datas lidas de outro mês param o job e avisam.
- **EVO-03** O robô **nunca** clica em Receber, Confirmar pagamento, Excluir, Cancelar, Estornar ou Baixar. "Enviar cobrança" só gera o link. Exceções combinadas: o bloqueio do app (COB-03, exclui e recria o login do app) e a desmarcação do FREE (AGE-04).
- **EVO-05** 2FA do EVO: a **chave do autenticador** (`EVO_TOTP_SECRET`) é salva pelo admin em WhatsApp → Configuração → 🔑 Chave do autenticador do EVO (aceita a chave ou o texto inteiro do QR; grava no `Experimental/.env`; a tela nunca mostra a chave, só "configurada" e o código de agora para conferir). O robô relê a chave do `.env` a cada login (`evo-totp.segredo()`), sem reiniciar. Sem chave, o código por e-mail é digitado no mesmo quadro.
- **EVO-04** A API do EVO aceita ~40 pedidos/min: use o limitador (`evo_ratelimit.py`) e a memória por turma; não multiplique leituras.

## Aula experimental
- **AGE-01** Formulário público: **uma experimental por pessoa** (mesmo e-mail, telefone ou CPF) — bloqueia sem cadastrar nem vender. (decisão do dono, 23/11/2026)
- **AGE-02** Pela SoFIA a AGE-01 **não** se aplica (regra SOF-05). (decisão do dono, 23/11/2026)
- **AGE-03** Limite de experimentais por turma e horário (arquivo `sofia-exp-limite.txt`, editado no painel); vale só para as turmas SlimFit, não o Circuito. (decisão do dono, 23/11/2026)
- **AGE-04** Plano FREE (grupo 2): marca com no máximo **1 dia** de antecedência; o robô desmarca o que foi marcado com 2+ dias e avisa no grupo da equipe. (decisão do dono, 23/11/2026)
- **AGE-05** Turma cheia não é erro de leitura: "lotada" devolve alternativas; soluço do EVO (timeout, limite) não vira "lotada".
- **AGE-07** Atividade e serviço da aula experimental de cada unidade (SlimFit: atividade e serviço, por id ou nome; Circuito Slim: id do serviço) ficam no painel, em WhatsApp → Cadastro Express (só admin). O salvo ali (`data/slimfit-evo.json`, `data/circuito-servico.txt`) vale antes do `.env` e o Python lê a cada uso (`config.slimfit_atividade/servico`), sem reiniciar. Para descobrir os números: `run_agendamento.py services`. Grade **vazia** não é enviada ao formulário (`push_slots.py` avisa e o formulário fica com a anterior). À mão no servidor, os scripts leem também o `.env` do robô (`env_robo.py`).
- **AGE-08** A grade da experimental (Cadastro Express, formulário e SoFIA) mostra os próximos **14 dias** por padrão; cada loja muda (1 a 30) no mesmo quadro da AGE-07 (`data/grade-dias.txt`, depois `FORM_DAYS` do `.env`). Fonte única: `config.grade_dias()`. O EVO da loja também precisa aceitar marcar com essa antecedência. (decisão do dono, 30/11/2026)

## Formulário (Flask)
- **AGE-06** Rotas internas exigem token (`FORM_OUTBOX_TOKEN`, `FORM_SLOTS_TOKEN`, `SOFIA_TOKEN`). Públicas: as páginas, `/api/slots`, `/api/book` e, por ora, `/api/diag-evo` (achado R4 em `docs/rastreabilidade.md`).

Teste antes de commit: `cd Experimental/src/agendamento_evo && python3 -m tests.test_offline` (EVO simulado, sem rede).

## Migração para o Fitily (sistema de gestão da franquia)
Mapa do que depende do EVO e rota correspondente no Fitily: `docs/migracao-evo/mapa-dependencias-evo.md`.
Especificação da API: `docs/migracao-evo/fitily-openapi.json`.
- **FIT-01** A ligação com o Fitily (`fitily-api.js`) **só lê** (GET); as únicas gravações são marcar a experimental (FIT-06) e gerar o link de assinatura do contrato (FIT-07). A chave (`FITILY_API_KEY`) é salva pelo admin em WhatsApp → Configuração → 🔄 Sistema de gestão, grava no `Experimental/.env`, é relida a cada uso e a tela nunca a mostra (só "configurada").
- **FIT-02** Cada unidade usa o **EVO** até o admin virar a loja em WhatsApp → Configuração → 🔄 Sistema de gestão → **Virar para o Fitily** (`fonte-gestao.virar`, só admin, registrado na auditoria). O botão só funciona com a chave salva e as três origens escolhidas (FIT-05); grava o dia da virada (`desde`) e dá para **voltar para o EVO** no mesmo quadro. Antes da virada o Fitily só é comparado. Virada loja por loja, começando pelo **Guará** (decisão do dono, 13/12/2026; antes era o Park Sul, 08/12/2026).
- **FIT-03** No máximo 4 pedidos por segundo ao Fitily (a API aceita 5), um de cada vez; limite (429), erro de rede ou 5xx tentam de novo até 3 vezes; períodos em blocos de até **62 dias**; alunas lidas página por página até o fim.
- **FIT-04** Comparação EVO × Fitily (06:20 e botão "Comparar agora"): só lê e grava `data/fitily-comparacao.json`; **nunca envia mensagem** nem grava no Fitily ou no EVO. Ativas pelo mesmo critério da foto do EVO (ativa ou trancada, com contrato valendo hoje; Circuito e VIP fora), casadas pelo número do cadastro do EVO (`evoId`). Se der erro, a tela mostra o erro e a comparação anterior.
- **FIT-05** Origem das leads no Fitily: o admin escolhe uma por canal (SoFIA, formulário, Cadastro Express), só entre as da lista lida do Fitily. Serve só aos relatórios do Fitily; o funil do painel continua com as nossas origens. (decisão do dono, 08/12/2026)
- **FIT-06** Aula experimental pelo Fitily (`evo_agendamento/fitily.py`), só na unidade que virou (FIT-02): mesma grade e mesmo retorno do EVO (formulário, SoFIA e Express não mudam). A única gravação é `POST /trial-bookings`. No Fitily **um telefone é uma pessoa** e marcar de novo troca a aula dela: antes de marcar confere o telefone (`/contacts`) — nome diferente (mãe x filha), aluna ou ex-aluna **não marca** (a página pública não mostra o nome de ninguém); o Express pergunta "mesma pessoa?" como hoje. O Fitily exige e-mail e **data de nascimento** de lead nova: a SoFIA pergunta só quando o Fitily pedir (decisão do dono, 08/12/2026); o Express tem o campo. AGE-01 é conferida no nosso log de agendamentos (CPF, e-mail, telefone) + lead já em experimental no Fitily. Remarcar = marcar de novo a mesma lead; desmarcar não existe na integração → a SoFIA avisa a recepção. O POST não repete em erro de rede e a rota da SoFIA não devolve 5xx no Fitily (quem chama repetiria).
- **FIT-08** Migração das experimentais na virada (`evo_agendamento/fitily_migracao.py`, botões **Simular** e **Migrar agora** no quadro da virada, só admin): leva para o Fitily as experimentais **futuras** marcadas no EVO, sem nova leitura do EVO — a agenda vem do "Histórico de experimentais" (`data/experimentais-historico.json`) e os dados da pessoa do nosso log (`data/bookings.json`). Depois da virada o histórico passa a ler o Fitily e perde a agenda do EVO, por isso o **Simular feito antes da virada guarda uma cópia** (`data/fitily-migracao-agenda-evo.json`), que a migração usa depois; o botão "Virar para o Fitily" só libera depois dessa simulação e "Migrar agora" não roda sem a cópia. Simular **não grava nada** no Fitily; migrar só depois da virada e só por `POST /trial-bookings` (FIT-01). Quem já foi migrada não é marcada de novo. Sem telefone (marcada direto no EVO) ou lead nova sem e-mail → lista "A recepção marca no Fitily". Lead nova sem data de nascimento entra com **01/01/2000** e fica na lista "Nascimento a confirmar"; o robô **ignora essa data** (sem parabéns, fora da planilha — `fitily-alunas.nascimento`). O resultado (`data/fitily-migracao-exp.json`) fica sem e-mail e com o telefone mascarado. A aula antiga continua no EVO: o robô não desmarca nada lá (EVO-03). (decisão do dono, 13/12/2026)
- **FIT-07** Robô pelo Fitily, só na unidade que virou (FIT-02): os jobs leem do Fitily nas **mesmas formas** que liam do EVO (`fonte-robo.js` escolhe o leitor; `fitily-scraper.js`, `fitily-alunas.js`, `fitily-cobranca.js`; foto das ativas em `run_ativas_foto.py`), então as regras de envio não mudam. Id da pessoa = número do EVO de quem migrou, senão o id do Fitily. Cobrança pelo robô **desligada** na loja Fitily (`fitily-cobranca.LIGADA`): a baixa dos pagamentos é manual e o robô cobraria quem já pagou (decisão do dono, 09/12/2026); quando ligar, vai **sem link** (mensagem "saldo devedor"). Contrato sem assinatura (`fitily-assinatura.js`): o link do Fitily é gerado por gravação e cada link novo cancela o anterior, então o robô gera **uma vez** e reaproveita enquanto vale; não mexe em link que a recepção mandou ("pending" que não é nosso) nem em contrato que já existia na 1ª leitura depois da virada (veio do EVO). (decisão do dono, 09/12/2026) Não rodam na loja Fitily: "boleto vence hoje", bloqueio do app, antecedência do FREE, grade de fixas e pagamento dos professores. Ausentes e "Sentimos sua falta" contam as presenças **a partir do dia da virada** (`fonte-gestao` `desde`): as de antes ficaram no EVO, então ninguém vira ausente só por não ter presença no Fitily. O **ensaio** (WhatsApp → Configuração → 🔄 Sistema de gestão) lê o Fitily e mostra quem receberia **cada envio** hoje (os que dependem só das conversas do WhatsApp ficam de fora): **nunca envia**, não enfileira, não grava no Fitily, não anota a base das assinaturas; antes da virada faz de conta que a loja virou hoje; só grava `data/fitily-ensaio.json` (sem os números de celular) e a foto das ativas lida do Fitily vai para um arquivo temporário (`run_ativas_foto.py --fitily --saida`), nunca para a foto real.
