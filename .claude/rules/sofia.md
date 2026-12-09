---
paths:
  - "ChatBot/**"
  - "Experimental/src/sofia-*.js"
  - "Experimental/src/painel-sofia.js"
  - "Experimental/src/wa-versao-reserva.js"
  - "Experimental/src/wa-qr-tela.js"
  - "Experimental/src/ia-conta.js"
  - "Experimental/src/sofia-aquecimento.js"
  - "scripts/sofia.js"
---

# SoFIA (IA no WhatsApp próprio da loja)

`ChatBot/sofia-listener.ts` (WhatsApp, fila, campanhas) + `sofia.ts`/`sofia-engine.ts` (IA).
Dados em `SOFIA_DIR` (fora do repositório). O painel edita o prompt e as configurações
em `SOFIA_DIR`; os modelos versionados são os `*.default.*`.

- **SOF-01** Quando a recepção assume a conversa, a SoFIA pausa naquela conversa.
- **SOF-02** Campanha: teto por dia (padrão **40**), janela de horário e pausa entre envios; cada pessoa recebe **uma vez**; campanha cancelada não volta. (decisão do dono para o teto padrão, 23/11/2026)
- **SOF-03** Conexão: esperas crescentes entre tentativas (1, 2, 4, 8, 15 min, guardadas em `.sofia-boot-fails`); o login salvo **não** é apagado sozinho — só pelo painel ("QR novo") ou pelo `slimfit-sofia` (decisão do dono, 24/11/2026; o antigo "apaga depois de 8 falhas" só volta com `SOFIA_LIMPAR_LOGIN_APOS=8` no `.env`). Reconectar: painel (🔧 Reconectar a SoFIA) ou `slimfit-sofia` — nunca mandar o dono apagar pasta de sessão.
- **SOF-04** Versão do WhatsApp Web: ao vivo; se a página abre mas a conexão fica sem estado, usa a versão **reserva** por 7 dias. Mesma regra do robô — fonte única em `Experimental/src/wa-versao-reserva.js` (a SoFIA repete a lógica em TypeScript; mudou um, mude o outro).
- **SOF-08** QR pela tela: sem login, o WhatsApp Web (desde 2.3000.1055969240, 24/11/2026) abre a tela nova de entrada e a biblioteca não avisa o QR. SoFIA e robô copiam o QR **da página** para o painel (renova sozinho), deixam marcado "continuar conectado" e, quando alguém escaneia: se a biblioteca já conectou sozinha, **seguem no mesmo processo** (reiniciar logo após vincular deixava duas conexões e o WhatsApp desfazia o vínculo — Lago Norte, 24/11/2026); se autenticou e ainda sincroniza, esperam até **5 min** antes de desistir (`esperarConexaoAposLogin`); só então fecham o navegador de verdade e sobem de novo com o login salvo. "Conectar por código" também pela página (módulo interno do WhatsApp Web ou tela "Conectar com número de telefone"), um pedido a cada **3 min**; com o código na tela a leitura não clica em nada. Fonte única: `Experimental/src/wa-qr-tela.js` (a SoFIA importa).
- **SOF-09** IA parada (sem crédito na Anthropic ou chave recusada): não repete a chamada; avisa a equipe no celular (ntfy) **uma vez** por episódio — o episódio acaba quando a IA volta a responder. A lead recebe a mensagem de "instabilidade". Fonte única: `Experimental/src/ia-conta.js`.
- **SOF-10** A IA da conversa só recebe as ferramentas da SoFIA (`tools: []` nas opções de `sofia.ts`): as do Claude Code (terminal, arquivos, web) ficam de fora — custam tokens em toda chamada e não são para ela.
- **SOF-11** Modelos da IA: conversa e extração escolhidos no painel (`sofia-modelo.json`; lista igual em `sofia.ts` e `sofia-editor.js`). **Haiku 5.5** só para extração (resumos, tags, ficha, frases), nunca na conversa, e sempre sem pensamento (`semPensar`), senão as respostas curtas saem vazias. Trocar o modelo da conversa é decisão do dono (24/11/2026: fica no Sonnet 5).
- **SOF-12** Envios que a SoFIA **inicia** (cobrança, campanha, follow-up): esperam **30 min** depois de cada conexão (`SOFIA_QUIETO_MIN`) e não saem com o **número em aquecimento** (SoFIA → Configuração, 3/7/14 dias, até 30) — aí cobrança e follow-up são descartados (cobrança fica no Log; o robô repõe; os follow-ups ficam listados no quadro do aquecimento, `sofia-aquecimento-followups.jsonl`, para a recepção retomar à mão — a lista zera num aquecimento novo), o aviso de "app reativado" (`tipo: app`, gravado uma vez só) fica **guardado** na fila e o grupo da equipe é avisado para falar com a aluna, e a campanha espera. Responder quem escreve, avisos à equipe e mensagens da recepção seguem. Fonte única: `Experimental/src/sofia-aquecimento.js`. (decisão do dono, 24/11/2026)
- **SOF-13** Quem **já fez experimental** (etiquetas do painel, `contextoHistorico` em `sofia.ts`): a SoFIA não se apresenta de novo, **nunca pergunta como foi a aula antiga** e convida para uma **aula para relembrar** — **gratuita**, sempre com esse nome; se ela já pediu para marcar, vai direto ao agendamento numa mensagem só. (decisão do dono, 25/11/2026)
- **SOF-14** 1ª resposta de uma conversa **nova** com lead (sem etiqueta de aluna/ex-aluna/já fez experimental e sem campanha/follow-up pendente): a SoFIA recebe junto da mensagem a hora de Brasília e o cumprimento do período (bom dia até 11:59, boa tarde até 17:59, boa noite) e a ordem de fazer a **abertura** (cumprimento + "tudo bem com você?" + apresentação) antes de tudo, mesmo que a lead já peça para agendar (`lembreteAbertura` em `sofia.ts`). Vai na mensagem, não no prompt, para não quebrar o cache. Se a IA pular a abertura mesmo assim, a SoFIA põe na frente o cumprimento + "Tudo bem com você?" + as boas-vindas do prompt da loja (`garantirAbertura`); o log `(abertura)` diz se a abertura foi pedida e, se não, por quê.
- **SOF-15** Agendamento da experimental: com horário com vaga + nome + e-mail, a SoFIA chama `solicitar_agendamento` **na mesma resposta**, sem outra pergunta antes; a pergunta de indicação vem **depois** do ok (descrição da ferramenta em `sofia.ts` e os prompts `sofia-prompt.default.txt` / `.setorbueno.txt`). Sorocaba, 06/12/2026: a pergunta de indicação antes de agendar deixou uma lead sem aula.
- **SOF-16** A SoFIA **não responde** a contas do sistema da Meta/WhatsApp — o número do Facebook (+44 7710 173736), códigos de confirmação e avisos do WhatsApp Business sobre anúncios (`pareceMensagemDoSistema` em `sofia.ts`): a mensagem fica no painel, sem tags, sem "digitando" e sem resposta. Lago Norte, 07/12/2026: responder a esse número desfez o vínculo da SoFIA duas vezes no mesmo dia.
- **SOF-17** Aluna contratada (etiqueta de aluna, ou ela diz que treina aqui): a SoFIA **não consulta nem altera nada da aluna** (aulas, horário, remarcação, reposição, contrato, trancamento). Se ela pedir isso, a SoFIA diz que a recepção vai chamá-la, **avisa o WhatsApp da recepção** (painel → SoFIA → Alunas contratadas; um aviso por conversa) e **manda o link do WhatsApp da recepção** (o link que o prompt da loja já usa; sem ele, o número do painel). Ferramenta `chamar_recepcao` em `sofia.ts`; a instrução vai também no contexto de aluna, para valer acima do prompt antigo das lojas. No horário da recepção continua calada (como antes). (decisão do dono, 03/12/2026)
- **SOF-05** Agendamento pela SoFIA **pode** marcar experimental para quem já fez uma (não aplica AGE-01). (decisão do dono, 23/11/2026)
- **SOF-06** Cobrança: a SoFIA envia a fila que o robô grava (`cobranca-outbox.jsonl`), até 3 tentativas por item; regras de cobrança em `envio.md` (COB).
- **SOF-07** Chaves da IA e da transcrição só no `.env`/painel (Credenciais), nunca no código nem no chat.

Conferir antes de commit: `ChatBot/node_modules/.bin/esbuild ChatBot/sofia-listener.ts --format=esm --platform=node --log-level=error > /dev/null` (e `sofia.ts`, `sofia-engine.ts`).
Reiniciar a SoFIA só fora dos horários de envio.
