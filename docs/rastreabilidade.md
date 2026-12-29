# Matriz de rastreabilidade — cada regra, onde está e o que a garante

Toda regra do sistema tem um código (`ÁREA-NN`) definido **uma vez** num arquivo de
`.claude/rules/`. Aqui cada código aparece numa linha com: onde a regra está no código,
o teste que a garante e a cobertura.

- **✅** o teste confere a regra inteira · **parcial** confere uma parte (o que falta vem
  escrito) · **❌** não há teste · **processo** é regra de trabalho (como publicar, como
  testar), garantida pela revisão e pelo CI, não por um teste de código.
- Coluna "Teste": `` `arquivo` › começo do título do teste `` (vários separados por `<br>`).
  `telas.js` é o teste de telas inteiro; `test_offline.py` › nome da função Python.
- O teste `testes/unidade/matriz.test.js` confere esta matriz em todo PR: todo código das
  regras tem linha; todo teste citado existe; todo teste com código no nome está na linha
  do seu código; os arquivos de "Onde" existem; o resumo está em dia.
- Depois de mexer aqui: `cd Experimental && npm run matriz` reconta o resumo.
- Antes de um PR: `cd Experimental && npm run testar-alteracao` roda primeiro os testes
  das regras dos arquivos mexidos e avisa as regras deles que não têm teste.

## Resumo

<!-- resumo:inicio -->
| Área | Regras | ✅ | parcial | ❌ | processo |
|---|---|---|---|---|---|
| Envios a clientes | 33 | 17 | 11 | 5 | 0 |
| Painel | 17 | 10 | 3 | 2 | 2 |
| Padrão visual | 7 | 2 | 3 | 1 | 1 |
| SoFIA | 23 | 3 | 19 | 1 | 0 |
| EVO e aula experimental | 24 | 15 | 3 | 6 | 0 |
| Indicadores e tags | 13 | 12 | 0 | 1 | 0 |
| Dados e segredos | 8 | 5 | 2 | 0 | 1 |
| Demonstração | 4 | 3 | 0 | 0 | 1 |
| Publicar e atualizar | 14 | 3 | 7 | 1 | 3 |
| Testes | 10 | 6 | 0 | 0 | 4 |
| **Total** | 153 | 76 | 48 | 17 | 12 |

Regras de código (sem as de processo): **124 de 141** com teste (76 inteiras, 48 em parte); **17** sem teste.

Testes: 354 no total, 309 ligados a uma regra. Os outros 45 conferem funções que ainda não têm regra com código: `backup.test.js` (1), `botoes-handlers.test.js` (1), `cpu-carga.test.js` (3), `metas.test.js` (4), `outros-envios.test.js` (1), `push-eventos.test.js` (5), `push.test.js` (5), `retencao-atendimento.test.js` (4), `senha-evo.test.js` (1), `unidades-rede.test.js` (1), `visao-cliente.test.js` (2), `whatsapp-inicio.test.js` (3), `test_offline.py` (14).
<!-- resumo:fim -->

## Envios a clientes (`envio.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| ENV-01 | Anota o envio na hora; nunca manda em dobro | `retomada-sofia.js`, `followup-encerramento.js`, `whatsapp-sender.js`, `boas-vindas.js`, `vence-hoje.js`, `saidas-grupos.js`, `assinaturas.js`, `ChatBot/sofia-listener.ts` | `retomada.test.js` › RET-01 ENV-01 envia uma vez só<br>`encerramento.test.js` › FUP-03 ENV-01 manda o encerramento<br>`confirmacao-envio.test.js` › CONF-01 confirmação<br>`boas-vindas.test.js` › ALU-03 boas-vindas<br>`envio-interrompido.test.js` › ENV-01 job interrompido<br>`envio-interrompido.test.js` › ENV-01 ALU-07 contrato<br>`envio-interrompido.test.js` › ENV-01 ALU-03 boas-vindas<br>`envio-interrompido.test.js` › DAD-06 ENV-01 SOF-02 na SoFIA | parcial: follow-up, no-show, FREE e contratos a vencer não guardam registro próprio (o "Rodar agora" pede confirmação); campanha conferida pelo texto do código |
| ENV-02 | Sem conseguir ler ou confirmar, não envia | `retomada-sofia.js`, `followup-encerramento.js`, `resumo-semanal.js`, `evo-tabela-aniversario.js`, `renovacoes-mes-grupo.js`, `renovacao-fila.js`, `resumo-dia.js` | `retomada.test.js` › RET-01 ENV-02 sem conseguir ler<br>`encerramento.test.js` › FUP-03 ENV-02 sem conseguir ler<br>`resumo-semana-refazer.test.js` › GRP-01 ENV-02 resumo da semana: se o WhatsApp falhar<br>`aniversario-tabela.test.js` › EVO-02 trava: datas de outros meses<br>`renovacao-fila.test.js` › ALU-01 ENV-02 renovação<br>`envio-interrompido.test.js` › ENV-02 resumo do dia | parcial: contratos a vencer (sem o filtro do EVO não envia lista vazia) sem teste |
| ENV-03 | Um job por vez | `scheduler.js`, `jobs-batimento.js` | `fila-jobs.test.js` › ENV-03 ENV-04 job que desistiu de esperar | parcial: confere a espera da vez, não dois jobs disputando o robô |
| ENV-04 | Job perdido roda depois só das 7h às 21h e com até 3 h de atraso | `jobs-batimento.js`, `scheduler.js` | `fila-jobs.test.js` › ENV-04 ENV-05 job que esperava a vez<br>`fila-jobs.test.js` › ENV-03 ENV-04 job que desistiu<br>`fila-jobs.test.js` › ENV-04 de noite não manda nada<br>`fila-jobs.test.js` › ENV-04 job sem etiqueta<br>`fila-jobs.test.js` › ENV-04 "Rodar agora" da Saúde | ✅ |
| ENV-05 | Job interrompido no meio não repete sozinho; "Rodar agora" do painel interrompido vira "clique de novo" | `jobs-batimento.js`, `scheduler.js` | `fila-jobs.test.js` › ENV-04 ENV-05 job que esperava a vez<br>`fila-jobs.test.js` › ENV-05 pedido do painel | ✅ |
| ENV-06 | Texto de `mensagens.js`; `{nome}` some quando não há nome | `mensagens.js` | `contatos-mensagens.test.js` › ENV-06 mensagens: preenche<br>`contatos-mensagens.test.js` › ENV-06 mensagens: todo texto padrão | ✅ |
| ENV-07 | Contato achado pelo telefone com ou sem o 9 | `contatos.js` | `contatos-mensagens.test.js` › ENV-07 telefone: normaliza<br>`contatos-mensagens.test.js` › ENV-07 contato é achado | ✅ |
| ENV-08 | Trancada não recebe avisos de ausência nem de vencimento | `suspensoes.js`, `sentimos-falta.js`, `ausentes-10-dias.js`, `renovacao-fila.js` | `renovacao-fila.test.js` › ALU-01 renovação: quem já tem | parcial: só o aviso de renovação tem teste; ausência sem teste |
| ENV-09 | WhatsApp do robô sem responder: 2 verificações seguidas avisam a equipe e religam | `wa-client.js` | `whatsapp-keepalive.test.js` › ENV-09 WhatsApp oco<br>`whatsapp-keepalive.test.js` › ENV-09 conectado sem as peças<br>`whatsapp-keepalive.test.js` › ENV-09 uma falha solta<br>`whatsapp-keepalive.test.js` › ENV-09 página recarregou | ✅ |
| CONF-01 | Confirmação da aula: hoje 08:30 e amanhã 15:30; anota quem recebeu | `scheduler.js`, `whatsapp-sender.js`, `horarios.js` | `confirmacao-envio.test.js` › CONF-01 confirmação | parcial: os horários padrão não têm teste |
| CONF-02 | 2ª mensagem 1h30+ depois, aula ainda longe, sem resposta | `confirmacao-sem-resposta.js` | `confirmacao-sem-resposta.test.js` › CONF-02 2ª mensagem<br>`datas.test.js` › CONF-02 confirmação: a hora da aula | ✅ |
| CONF-03 | Quem segue sem responder entra uma vez na lista da equipe | `confirmacao-sem-resposta.js` | `confirmacao-sem-resposta.test.js` › CONF-03 lista da equipe | ✅ |
| CONF-04 | Áudio da professora da aula depois do texto; professora pela coluna do EVO ou 1ª célula que parece nome | `evo-scraper.js`, `experimentais-hist.js`, `whatsapp-sender.js`, `audios-msg.js` | `audio-professora.test.js` › CONF-04 professora da aula<br>`audio-professora.test.js` › CONF-04 áudio | ✅ |
| FUP-01 | Follow-up pós-aula 10:30 e 16:00 | `followup-experimental.js` | — | ❌ |
| FUP-02 | Faltou (no-show) 11:30 e 19:30 | `follow-up-no-show.js` | `envio-interrompido.test.js` › FUP-02 faltou | parcial: o envio e o período; os horários não têm teste |
| FUP-03 | Encerramento no dia seguinte só para quem não respondeu, não virou aluna e não agendou | `followup-encerramento.js`, `agendou-registro.js` | `encerramento.test.js` › FUP-03 ENV-01 manda o encerramento<br>`encerramento.test.js` › FUP-03 quem virou aluna<br>`encerramento.test.js` › FUP-03 quem agendou de novo<br>`encerramento.test.js` › FUP-03 ENV-02 sem conseguir ler | ✅ |
| RET-01 | Retomada: 24h+ sem resposta, dentro de N dias, sem impedimento | `retomada-sofia.js` | `retomada.test.js` › RET-01 escolhe só quem está na janela<br>`retomada.test.js` › RET-01 ENV-01 envia uma vez só<br>`retomada.test.js` › RET-01 se a recepção já falou<br>`retomada.test.js` › RET-01 ENV-02 sem conseguir ler | ✅ |
| ALU-01 | Renovação: avisa quem vence em exatos 7 dias; quem já renovou (contrato na fila) e trancada ficam de fora; sem a foto das ativas não envia | `renovar-contratos.js`, `renovacao-config.js`, `renovacao-fila.js`, `fitily-alunas.js` | `renovacao-fila.test.js` › ALU-01 renovação: quem já tem<br>`renovacao-fila.test.js` › ALU-01 ENV-02 renovação<br>`renovacao-fila.test.js` › ALU-01 renovação: o job | parcial: a leitura do segmento no EVO (navegador) e o "exatos 7 dias" sem teste |
| ALU-02 | "Vence hoje": só SlimFit, uma vez por contrato; 60+ = leitura suspeita | `vence-hoje.js` | `datas.test.js` › ALU-02 "vence hoje" | parcial: conferidos os dias cobertos e o texto; "só SlimFit", "uma vez por contrato" e a trava dos 60 sem teste |
| ALU-03 | Boas-vindas: nova, retorno e renovação | `boas-vindas.js` | `boas-vindas.test.js` › ALU-03 boas-vindas<br>`envio-interrompido.test.js` › ENV-01 ALU-03 boas-vindas | ✅ |
| ALU-04 | Indicação aos 30 dias: aluna nova × já foi aluna (voltou ou renovou, começa desligada) | `boas-vindas.js` | `boas-vindas.test.js` › ALU-04 indicação: aos 30<br>`boas-vindas.test.js` › ALU-04 indicação: aluna nova | ✅ |
| ALU-05 | "Sentimos sua falta": 14 dias, 2ª 10 dias depois | `sentimos-falta.js` | `datas.test.js` › ALU-05 "Sentimos sua falta" | parcial: "depois nada até ela voltar" sem teste |
| ALU-06 | Lista de ausentes da equipe com 10 dias | `ausentes-10-dias.js` | — | ❌ |
| ALU-07 | Contrato sem assinatura: seg/qua/sex, 1×/dia; "Não enviar" vale sempre | `assinaturas.js` | `outros-envios.test.js` › ALU-07 contrato sem assinatura<br>`envio-interrompido.test.js` › ENV-01 ALU-07 contrato | parcial: dias da semana sem teste |
| ALU-08 | Quem não renovou sai dos grupos | `saidas-grupos.js` | — | ❌ |
| ALU-09 | Aniversário: coluna certa; não manda se o celular é de outra aluna | `aniversariantes.js`, `evo-tabela-aniversario.js` | `cobranca-aniversario.test.js` › ALU-09 aniversário<br>`aniversario-tabela.test.js` › EVO-02 ALU-09 lê a data | ✅ |
| COB-01 | Cobrança no máximo 1×/dia; só marca com envio confirmado | `inadimplentes.js`, `fila-cobranca.js`, `ChatBot/sofia-listener.ts` | `cobranca-aniversario.test.js` › COB-01 cobrança<br>`fila-cobranca.test.js` › COB-01 SOF-06 fila de cobrança<br>`fila-cobranca.test.js` › COB-01 a SoFIA conclui | ✅ |
| COB-02 | Boleto vencido há 2+ dias e aviso no dia do vencimento | `inadimplentes.js`, `inadimplentes-config.js` | `cobranca-aniversario.test.js` › COB-02 cobrança<br>`cobranca-aniversario.test.js` › COB-02 busca ampla de boletos | parcial: o prazo de 2+ dias ajustável no painel sem teste |
| COB-03 | Bloqueio do app com pendência há 11+ dias | `bloqueio-app.js` | — | ❌ |
| GRP-01 | Resumo da semana "Rodar de novo" vale como o envio do dia | `resumo-semanal.js` | `resumo-semana-refazer.test.js` › GRP-01 resumo da semana: rodar de novo<br>`resumo-semana-refazer.test.js` › GRP-01 ENV-02 resumo da semana: se o WhatsApp falhar<br>`resumo-semana-refazer.test.js` › GRP-01 o Log oferece | ✅ |
| GRP-02 | Circuito: convocatória quarta e lembrete sexta, só com Circuito no sábado | `enviar-circuito.js` | — | ❌ |
| GRP-03 | Grupo achado pelo nome sem ligar para acento, traço, espaço ou invisíveis; sem achar, o erro mostra os parecidos | `wa-client.js` | `grupo-nome.test.js` › GRP-03 acha o grupo<br>`grupo-nome.test.js` › GRP-03 parte do nome<br>`grupo-nome.test.js` › GRP-03 sem achar | ✅ |
| GRP-04 | Nome do grupo trocado no painel vale no próximo envio, sem reiniciar o robô | `grupos.js`, `resumo-dia.js`, `ausentes-10-dias.js`, `aniversariantes-mes-grupo.js`, `renovacoes-mes-grupo.js`, `enviar-circuito.js`, `presentes-pendentes-grupo.js` | `grupo-nome.test.js` › GRP-04 nome do grupo trocado no painel | ✅ |

## Painel (`painel.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| PAI-01 | Toda rota exige login, menos as públicas | `painel-mensagens.js` | `permissoes.test.js` › PAI-01 PAI-02 usuário sem nenhuma permissão<br>`perfis.test.js` › PAI-01..04 cada perfil<br>`unidades-rede.test.js` › PAI-01 PAI-03 no painel: /unidades | ✅ |
| PAI-02 | Rota nova tem regra de acesso no servidor | `painel-mensagens.js`, `painel-sofia.js`, `painel-whatsapp.js` | `permissoes.test.js` › PAI-01 PAI-02 usuário sem nenhuma permissão<br>`perfis.test.js` › PAI-01..04 cada perfil<br>`sofia-reconectar.test.js` › SOF-03 PAI-02 no painel<br>`rotas-telas.test.js` › PAI-02 todo fetch | ✅ |
| PAI-03 | Admin vê tudo; Perfis, sistema e credenciais só admin | `painel-mensagens.js` | `perfis.test.js` › PAI-01..04 cada perfil<br>`senha-evo.test.js` › DAD-05 PAI-03 no painel<br>`unidades-rede.test.js` › PAI-01 PAI-03 no painel: /unidades | ✅ |
| PAI-04 | Permissões por tela de `usuarios.js`; chave desconhecida descartada | `usuarios.js` | `perfis.test.js` › PAI-01..04 cada perfil | ✅ |
| PAI-05 | Login: 10 erros em 15 min bloqueiam; cookie HttpOnly, assinado | `painel-mensagens.js`, `usuarios.js`, `painel-base.js` | `sessao-senha.test.js` › PAI-05 PAI-12 senha redefinida | parcial: bloqueio por IP e queda das sessões; o bloqueio por usuário e os atributos do cookie não têm teste |
| PAI-06 | Ação que grava registra quem fez (auditoria) | `auditoria.js` | — | ❌ |
| PAI-07 | Todo dado no HTML passa por `esc()` | `painel-base.js`, `painel-componentes.js`, `planilha.js` | `componentes.test.js` › VIS-03 tabela padrão: texto vindo de fora<br>`unidades-rede.test.js` › tela de acesso<br>`painel-entradas.test.js` › PAI-07 no código das telas<br>`painel-entradas.test.js` › PAI-07 PAI-09 no painel<br>`painel-entradas.test.js` › PAI-07 planilhas exportadas | parcial: dado em `<script>` e em confirm() em todas as telas; no HTML solto, só a tabela padrão, a tela de acesso, Contatos, Tags e Conversas |
| PAI-08 | Usar as peças de `painel-base.js` antes de criar outra | `painel-base.js` | — | processo |
| PAI-09 | `fetch` responde `{ ok, erro }`; formulário responde 303 | `painel-mensagens.js`, `painel-componentes.js` | `componentes.test.js` › VIS-06 erro ao salvar<br>`painel-entradas.test.js` › PAI-07 PAI-09 no painel | parcial: a janela de erro e o corpo vazio em 6 rotas; as outras respostas não |
| PAI-10 | Demonstração: nenhum POST executa | `painel-mensagens.js`, `demo-guard.js` | — | ❌ |
| PAI-11 | Tela nova entra em `TELAS` de `telas.js` | `testes/tela/telas.js` | — | processo |
| PAI-12 | Usuário criado/redefinido cria a própria senha no primeiro acesso | `usuarios.js`, `painel-mensagens.js`, `painel-publicas.js` | `trocar-senha.test.js` › PAI-12 primeiro acesso<br>`sessao-senha.test.js` › PAI-05 PAI-12 senha redefinida | ✅ |
| PAI-13 | Log de envios de hoje mostra os envios automáticos com problema (mesma lista da Saúde) | `envios-auto.js`, `painel-whatsapp.js`, `painel-indicadores.js` | `envios-auto.test.js` › PAI-13 envios automáticos com problema<br>`envios-auto.test.js` › PAI-13 todo ▶️ Rodar agora | ✅ |
| PAI-14 | Slim Club desligado na unidade (`SLIMCLUB_DESLIGADO=1`): sem aba e páginas com 404 | `slimclub.js`, `painel-mensagens.js`, `painel-base.js` | `slimclub-desligado.test.js` › PAI-14 Slim Club desligado | ✅ |
| PAI-15 | Menu lateral (`PAINEL_MENU_LATERAL=1`): mesmas telas e permissões, grupo da tela atual aberto | `painel-base.js`, `setup-novo-studio.sh` | `menu-lateral.test.js` › PAI-15 menu lateral<br>`menu-lateral.test.js` › PAI-15 loja nova já nasce com o menu lateral | ✅ |
| PAI-16 | Log de envios: envios automáticos que rodaram no dia, com quantas mensagens saíram ou "nada a enviar" e o motivo | `jobs-resultado.js`, `scheduler.js`, `painel-whatsapp.js` | `jobs-resultado.test.js` › PAI-16 envios que rodaram: anota<br>`jobs-resultado.test.js` › PAI-16 envios que rodaram: o scheduler | ✅ |
| PAI-17 | Trocar de unidade: só as unidades liberadas no cadastro; entrada sem senha por bilhete assinado com a chave da rede | `troca-unidade.js`, `painel-troca-unidade.js`, `painel-mensagens.js`, `painel-perfis.js`, `usuarios.js`, `painel-base.js` | `troca-unidade.test.js` › PAI-17 bilhete<br>`troca-unidade.test.js` › PAI-17 trocar de unidade<br>`troca-unidade.test.js` › PAI-17 painel | ✅ |

## Padrão visual (`visual.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| VIS-01 | Simples: uma tela, um assunto | `painel-base.js` | — | processo |
| VIS-02 | Nada rola para o lado; no celular a tabela vira cartão | `painel-componentes.js`, `painel-base.js` | `componentes.test.js` › VIS-02 a tabela não usa rolagem lateral<br>`componentes.test.js` › VIS-02 o script que vai para o navegador<br>`componentes.test.js` › VIS-02/03/06 tabela padrão e janela de erro<br>`telas.js` | ✅ |
| VIS-03 | Lista longa é tabela (`uiTabela`) | `painel-componentes.js` | `componentes.test.js` › VIS-03 tabela padrão: busca<br>`componentes.test.js` › VIS-03 tabela padrão: texto vindo de fora<br>`componentes.test.js` › VIS-03 tabela vazia<br>`componentes.test.js` › VIS-02/03/06 tabela padrão e janela de erro<br>`telas.js` | parcial: a peça está testada; Funil, Professoras, Log, Auditoria e Campanhas ainda não a usam (`visual.md`) |
| VIS-04 | ⓘ em toda coluna e todo quadro de número | `painel-base.js`, `painel-componentes.js` | `componentes.test.js` › VIS-03 tabela padrão: busca | parcial: nenhum teste confere o ⓘ em todas as telas |
| VIS-05 | Cor só por classe ou token, nada de `#hex` em `style=` | `painel-base.js` | — | ❌ |
| VIS-06 | Erro ao salvar abre janela e marca o campo | `painel-componentes.js` | `componentes.test.js` › VIS-06 erro ao salvar<br>`componentes.test.js` › VIS-02/03/06 tabela padrão e janela de erro | parcial: a peça está testada; SoFIA, Formulários e Slim Club ainda usam `alert()` (`visual.md`) |
| VIS-07 | Toda tela conferida a 390 px e no computador | `testes/tela/telas.js` | `telas.js` | ✅ |

## SoFIA (`sofia.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| SOF-01 | Recepção assume → SoFIA pausa naquela conversa | `ChatBot/sofia-engine.ts`, `ChatBot/sofia-listener.ts`, `sofia-editor.js` | `sofia-humano.test.js` › SOF-01 recepção assume<br>`saudacao-automatica.test.js` › SOF-23 SOF-01 na SoFIA | parcial: a pausa dentro da SoFIA só pelo código |
| SOF-02 | Campanha: teto por dia, janela, pausa; uma vez por pessoa; cancelada não volta | `ChatBot/sofia-listener.ts`, `painel-mensagens.js` | `envio-interrompido.test.js` › DAD-06 ENV-01 SOF-02 na SoFIA | parcial: só a anotação na hora; teto, janela e pausa sem teste |
| SOF-03 | Conexão: esperas crescentes; reconectar pelo painel ou `slimfit-sofia` | `ChatBot/sofia-listener.ts`, `painel-sofia.js`, `scripts/sofia.js` | `sofia-reconectar.test.js` › SOF-03 reconectar: volta<br>`sofia-reconectar.test.js` › SOF-03 reconectar: se não volta<br>`sofia-reconectar.test.js` › SOF-03 reconectar: se nem o QR<br>`sofia-reconectar.test.js` › SOF-03 SoFIA: a pausa<br>`sofia-reconectar.test.js` › SOF-03 PAI-02 no painel | parcial: "não apaga o login sozinho" (TypeScript) sem teste |
| SOF-04 | WhatsApp Web: ao vivo; sem estado → versão reserva por 7 dias | `wa-versao-reserva.js`, `wa-client.js`, `ChatBot/sofia-listener.ts` | `whatsapp-versao-reserva.test.js` › SOF-04 robô: a versão ao vivo<br>`whatsapp-versao-reserva.test.js` › SOF-04 robô: conexão presa<br>`whatsapp-versao-reserva.test.js` › SOF-04 robô: nem a reserva<br>`whatsapp-versao-reserva.test.js` › SOF-04 reserva: o marcador | parcial: a cópia em TypeScript da SoFIA sem teste |
| SOF-05 | SoFIA pode agendar experimental para quem já fez | `ChatBot/rota_book_sofia.py`, `agendamento_evo/formulario_web/app.py` | — | ❌ |
| SOF-06 | Cobrança: a SoFIA envia a fila do robô, até 3 tentativas; mais de 24 h na fila não sai | `ChatBot/sofia-listener.ts`, `inadimplentes.js`, `fila-cobranca.js` | `cobranca-aniversario.test.js` › COB-01 cobrança<br>`sofia-duas-lojas.test.js` › SOF-06 cobrança velha<br>`fila-cobranca.test.js` › COB-01 SOF-06 fila de cobrança | parcial: as 3 tentativas da SoFIA sem teste |
| SOF-07 | Chaves da IA e da transcrição só no `.env`/painel | `painel-sofia.js`, `env-arquivo.js` | `trava-segredos.test.js` › DAD-07 trava de segredos: barra | parcial: a trava pega chave no código; o painel não tem teste |
| SOF-08 | QR pela tela nova de entrada do WhatsApp Web (SoFIA e robô) | `wa-qr-tela.js`, `wa-client.js`, `ChatBot/sofia-listener.ts` | `qr-tela.test.js` › SOF-08 QR pela tela: copia<br>`qr-tela.test.js` › SOF-08 QR pela tela: uma leitura<br>`qr-tela.test.js` › SOF-08 robô: na tela<br>`qr-tela.test.js` › SOF-08 robô: "Conectar por código"<br>`qr-tela.test.js` › SOF-08 robô: código de conexão que ninguém digitou<br>`qr-tela.test.js` › SOF-08 tela nova de entrada<br>`qr-tela.test.js` › SOF-08 código pela tela<br>`qr-tela.test.js` › SOF-08 robô: se o WhatsApp<br>`sofia-aquecimento.test.js` › SOF-08 SoFIA<br>`qr-tela.test.js` › SOF-08 depois do login<br>`qr-tela.test.js` › SOF-08 leitura sem cliques | parcial: a SoFIA (TypeScript) usa a mesma peça mas não tem teste próprio; o WhatsApp de verdade só se confere na loja |
| SOF-09 | IA sem crédito / chave recusada: não insiste, avisa a equipe uma vez por episódio | `ia-conta.js`, `ChatBot/sofia.ts`, `ChatBot/sofia-listener.ts` | `ia-conta.test.js` › SOF-09 IA parada: reconhece<br>`ia-conta.test.js` › SOF-09 IA parada: avisa<br>`ia-conta.test.js` › SOF-09 SoFIA: não repete | parcial: a ligação no TypeScript é conferida pelo texto do código |
| SOF-10 | A IA só recebe as ferramentas da SoFIA (`tools: []`) | `ChatBot/sofia.ts` | `ia-conta.test.js` › SOF-10 SoFIA | parcial: conferido pelo texto do código |
| SOF-11 | Modelos da IA pelo painel; Haiku 5.5 só extração e sem pensamento | `sofia-editor.js`, `painel-sofia.js`, `ChatBot/sofia.ts` | `ia-modelos.test.js` › SOF-11 modelos<br>`ia-modelos.test.js` › SOF-11 SoFIA | parcial: o TypeScript é conferido pelo texto do código |
| SOF-13 | Já fez experimental: sem perguntar da aula antiga, convite para a aula para relembrar (gratuita) | `ChatBot/sofia.ts`, `painel-sofia.js` | `sofia-historico.test.js` › SOF-13 já fez experimental | parcial: conferido pelo texto do código (o que a IA responde só se vê na conversa) |
| SOF-14 | Conversa nova: cumprimento do período e abertura antes do agendamento | `ChatBot/sofia.ts` | `sofia-historico.test.js` › SOF-14 conversa nova<br>`sofia-historico.test.js` › SOF-14 se a IA pular a abertura | parcial: conferido pelo código (o que a IA responde só se vê na conversa) |
| SOF-15 | Agenda na mesma resposta com horário + nome + e-mail; indicação depois do ok | `ChatBot/sofia.ts`, `ChatBot/sofia-prompt.default.txt`, `ChatBot/sofia-prompt.setorbueno.txt` | `sofia-historico.test.js` › SOF-15 agenda assim que tem | parcial: conferido pelo texto (o que a IA faz só se vê na conversa) |
| SOF-16 | Não responde a contas do sistema da Meta/WhatsApp (código do Facebook, avisos de anúncio) | `ChatBot/sofia.ts`, `ChatBot/sofia-listener.ts` | `sofia-historico.test.js` › SOF-16 mensagem do sistema | ✅ |
| SOF-17 | Aluna: a SoFIA não mexe na conta dela; avisa a recepção e manda o link do WhatsApp da recepção | `ChatBot/sofia.ts`, prompts padrão, `painel-sofia.js` | `sofia-alunas.test.js` › SOF-17 aluna: a SoFIA não tem mais<br>`sofia-alunas.test.js` › SOF-17 aluna: o link vai para<br>`sofia-alunas.test.js` › SOF-17 aluna: prompts padrão | parcial: conferido pelo código e pelo texto dos prompts (o que a IA responde só se vê na conversa) |
| SOF-18 | Duas pessoas na mesma conversa: trava por pessoa; telefone próprio da outra pessoa; no máximo 3 por conversa | `ChatBot/sofia.ts`, `ChatBot/sofia-prompt.default.txt`, `ChatBot/sofia-prompt.setorbueno.txt` | `sofia-historico.test.js` › SOF-18 mãe e filha | parcial: a regra é conferida pelo código; o que a IA pergunta só se vê na conversa |
| SOF-19 | Proteção: marcadores do sistema neutralizados na mensagem da lead; teto de respostas por contato por dia | `ChatBot/sofia.ts` | `sofia-historico.test.js` › SOF-19 proteção | parcial: conferido pelo código (o que a IA faz com a mensagem só se vê na conversa) |
| SOF-20 | Fotos de perfil do WhatsApp nos avatares das Conversas (devagar, fora do Git, só quem vê Conversas/Contatos) | `ChatBot/sofia-listener.ts`, `sofia-editor.js`, `painel-mensagens.js`, `painel-sofia.js` | `sofia-historico.test.js` › SOF-20 fotos de perfil | parcial: a busca no WhatsApp de verdade só se vê na loja |
| SOF-21 | Uma SoFIA para duas lojas: unidade logo após a apresentação (vira a etiqueta), formulário/grade/mídias/recepção da loja escolhida; cada painel trata só a loja dele; etiqueta da unidade; aluna → recepção da loja dela | `sofia-unidades.js`, `ChatBot/sofia.ts`, `sofia-editor.js`, `painel-automacao.js`, `agendou-registro.js`, `auto-tag-alunas.js`, `retomada-sofia.js`, `contatos.js`, `painel-sofia.js` | `sofia-unidades.test.js` › SOF-21 tabela de preços igual nas lojas<br>`sofia-unidades.test.js` › SOF-21 imagens da grade e dos preços: o painel da 2ª loja grava nas dela<br>`sofia-unidades.test.js` › SOF-21 unidades da SoFIA<br>`sofia-unidades.test.js` › SOF-21 SoFIA: as ferramentas<br>`sofia-duas-lojas.test.js` › SOF-21 modo do painel<br>`sofia-duas-lojas.test.js` › SOF-21 agendamentos e pedidos<br>`sofia-duas-lojas.test.js` › SOF-21 indicadores:<br>`sofia-duas-lojas.test.js` › SOF-21 indicadores da loja principal<br>`sofia-duas-lojas.test.js` › SOF-21 simulador<br>`sofia-duas-lojas.test.js` › SOF-21 aviso automático<br>`sofia-duas-lojas.test.js` › SOF-21 mídias<br>`sofia-duas-lojas.test.js` › SOF-21 auto-tag:<br>`sofia-duas-lojas.test.js` › SOF-21 auto-tag na principal<br>`sofia-duas-lojas.test.js` › SOF-21 auto-tag sem saber<br>`sofia-duas-lojas.test.js` › SOF-21 auto-tag com a outra loja<br>`sofia-duas-lojas.test.js` › SOF-21 aluna pede a recepção<br>`sofia-duas-lojas.test.js` › SOF-21 Funil depois das duas lojas<br>`sofia-duas-lojas.test.js` › SOF-21 retomada da lead<br>`sofia-duas-lojas.test.js` › SOF-21 lead escolhe a loja<br>`sofia-duas-lojas.test.js` › SOF-21 cobrança das duas lojas<br>`sofia-duas-lojas.test.js` › SOF-21 cobrança da outra loja<br>`sofia-duas-lojas.test.js` › SOF-21 trava entre processos<br>`sofia-duas-lojas.test.js` › SOF-21 painel da 2ª loja<br>`sofia-duas-lojas.test.js` › SOF-21 juntar contatos repetidos<br>`sofia-duas-lojas.test.js` › SOF-21 etiqueta da loja com a outra loja<br>`sofia-duas-lojas.test.js` › SOF-21 arquivo de unidades feito à mão<br>`sofia-duas-lojas.test.js` › SOF-21 aluna:<br>`sofia-duas-lojas.test.js` › SOF-21 unidades no painel<br>`sofia-duas-lojas.test.js` › SOF-21 uma loja principal só<br>`sofia-duas-lojas.test.js` › SOF-21 código da aluna por loja<br>`sofia-duas-lojas.test.js` › SOF-21 conferência da etiqueta<br>`sofia-duas-lojas.test.js` › SOF-21 etiqueta da unidade renomeada<br>`sofia-duas-lojas.test.js` › SOF-21 filas divididas<br>`sofia-duas-lojas.test.js` › SOF-21 resultados dos agendamentos<br>`sofia-duas-lojas.test.js` › SOF-21 "agendou de novo" | parcial: a conversa de verdade com a IA (perguntar a unidade) e a retomada só pelo código |
| SOF-22 | Mensagem da IA nunca sai com marcador de nome ("[Nome]") | `marcador-nome.js`, `ChatBot/sofia.ts`, `ChatBot/sofia-listener.ts` | `marcador-nome.test.js` › SOF-22 marcador de nome<br>`marcador-nome.test.js` › SOF-22 outros jeitos<br>`marcador-nome.test.js` › SOF-22 a SoFIA passa | ✅ |
| SOF-23 | Mensagem automática (boas-vindas de anúncio, saudação do WhatsApp) não é resposta de gente: não pausa a SoFIA | `saudacao-automatica.js`, `ChatBot/sofia-listener.ts`, `painel-sofia.js`, `atendimento.js` | `saudacao-automatica.test.js` › SOF-23 saudação automática<br>`saudacao-automatica.test.js` › SOF-23 as que já estavam<br>`saudacao-automatica.test.js` › SOF-23 SOF-01 na SoFIA<br>`saudacao-automatica.test.js` › SOF-23 origem no registro<br>`saudacao-automatica.test.js` › SOF-23 mensagem antiga | ✅ |
| SOF-12 | Envios que a SoFIA inicia: 30 min após conectar e nada em aquecimento | `sofia-aquecimento.js`, `ChatBot/sofia-listener.ts`, `painel-sofia.js` | `sofia-aquecimento.test.js` › SOF-12 aquecimento<br>`sofia-aquecimento.test.js` › SOF-12 envios<br>`sofia-aquecimento.test.js` › SOF-12 SoFIA<br>`sofia-aquecimento.test.js` › SOF-12 fila de cobrança<br>`sofia-aquecimento.test.js` › SOF-12 bloqueio do app<br>`sofia-aquecimento.test.js` › SOF-12 follow-up segurado<br>`sofia-aquecimento.test.js` › SOF-12 painel | parcial: a ligação no TypeScript é conferida pelo texto do código |

## EVO e aula experimental (`evo.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| EVO-01 | Primeira recusa de senha: para de tentar | `evo-login-estado.js`, `evo-login.js` | `evo-login-recusado.test.js` › EVO-01 reconhece a recusa<br>`evo-login-recusado.test.js` › EVO-01 senha recusada<br>`evo-login-recusado.test.js` › EVO-01 login que seguiu normal<br>`evo-login-recusado.test.js` › EVO-01 código do EVO<br>`evo-login-recusado.test.js` › EVO-01 todo job | ✅ |
| EVO-02 | Aniversário pela coluna "Data de aniversário"; outro mês para o job | `evo-tabela-aniversario.js` | `aniversario-tabela.test.js` › EVO-02 ALU-09 lê a data<br>`aniversario-tabela.test.js` › EVO-02 dia/mês<br>`aniversario-tabela.test.js` › EVO-02 trava: datas de outros meses | ✅ |
| EVO-03 | O robô nunca recebe, estorna, exclui ou cancela no EVO | `evo-scraper.js`, `inadimplentes.js`, `bloqueio-app.js` | — | ❌ |
| EVO-05 | 2FA: chave do autenticador salva pelo admin no painel; o robô relê do .env a cada login | `evo-totp.js`, `painel-whatsapp.js`, `painel-mensagens.js` | `senha-evo.test.js` › EVO-05 chave do autenticador<br>`senha-evo.test.js` › DAD-05 PAI-03 no painel | ✅ |
| EVO-04 | API do EVO: ~40 pedidos/min, com limitador | `agendamento_evo/evo_agendamento/evo_ratelimit.py` | — | ❌ |
| AGE-01 | Formulário: uma experimental por pessoa | `agendamento_evo/formulario_web/app.py` | — | ❌ |
| AGE-02 | Pela SoFIA a AGE-01 não vale | `ChatBot/rota_book_sofia.py` | — | ❌ |
| AGE-03 | Limite de experimentais por turma (só SlimFit) | `agendamento_evo/evo_agendamento/config.py`, `painel-sofia.js` | — | ❌ |
| AGE-04 | FREE: no máximo 1 dia de antecedência; desmarca 2+ e avisa | `free-antecedencia.js`, `agendamento_evo/evo_agendamento/free_antecedencia.py` | — | ❌ |
| AGE-05 | Turma cheia devolve alternativas; soluço do EVO não vira "lotada" | `agendamento_evo/evo_agendamento/orchestrator.py` | `test_offline.py` › test_book_raises_when_full_with_alternatives | parcial: "soluço do EVO não vira lotada" sem teste |
| AGE-06 | Rotas internas do formulário exigem token | `agendamento_evo/formulario_web/app.py` | `test_offline.py` › test_age06_rotas_internas_do_formulario_exigem_senha | ✅ |
| AGE-07 | Atividade e serviço da experimental (SlimFit e Circuito) editados no painel; valem antes do `.env` | `painel-whatsapp.js`, `painel-mensagens.js`, `agendamento_evo/evo_agendamento/config.py` | `servicos-evo.test.js` › AGE-07 atividade e serviço<br>`test_offline.py` › test_slimfit_evo_painel_vale_antes_do_env<br>`test_offline.py` › test_push_slots_nao_envia_grade_vazia | ✅ |
| AGE-08 | Grade da experimental: 14 dias à frente por padrão, editável por loja (1 a 30) | `agendamento_evo/evo_agendamento/config.py`, `agendamento_evo/formulario_web/app.py`, `agendamento_evo/push_slots.py`, `painel-whatsapp.js` | `servicos-evo.test.js` › AGE-08 dias à frente<br>`test_offline.py` › test_grade_dias_painel_env_padrao | ✅ |
| FIT-01 | Fitily: ligação só de leitura (GET), menos marcar a experimental e gerar o link de assinatura; chave salva pelo admin, nunca mostrada | `fitily-api.js`, `painel-fitily.js`, `painel-mensagens.js` | `fitily.test.js` › FIT-01 a ligação<br>`fitily.test.js` › FIT-01 sem chave | ✅ |
| FIT-02 | Unidade no EVO até o admin virar a loja pelo painel (chave + três origens); dá para voltar | `fonte-gestao.js`, `painel-fitily.js`, `painel-mensagens.js`, `agendamento_evo/evo_agendamento/fitily.py` | `fitily.test.js` › FIT-02 virada loja por loja<br>`test_offline.py` › test_fit02_virada_python_igual_ao_painel | ✅ |
| FIT-03 | Fitily: até 4 pedidos/s, nova tentativa no 429/5xx, blocos de 62 dias, todas as páginas | `fitily-api.js` | `fitily.test.js` › FIT-03 limite | ✅ |
| FIT-04 | Comparação EVO × Fitily só lê; ativas pelo critério do EVO, casadas pelo número do EVO; depois da virada a comparação diária não roda | `fitily-comparar.js`, `scheduler.js`, `painel-fitily.js` | `fitily.test.js` › FIT-04 comparação:<br>`fitily.test.js` › FIT-04 comparação nunca<br>`fitily-so-evo.test.js` › FIT-07 loja no Fitily: Saúde sem a linha | ✅ |
| FIT-05 | Origem das leads no Fitily: uma por canal, só da lista do Fitily | `fonte-gestao.js`, `painel-fitily.js` | `fitily.test.js` › FIT-05 origem | ✅ |
| FIT-06 | Experimental pelo Fitily: mesma grade/retorno; só POST /trial-bookings; telefone de outra pessoa, aluna ou ex-aluna não marca; nascimento; AGE-01 pelo nosso log | `agendamento_evo/evo_agendamento/fitily.py`, `agendamento_evo/evo_agendamento/orchestrator.py`, `agendamento_evo/formulario_web/app.py`, `ChatBot/sofia.ts`, `painel-whatsapp.js` | `test_offline.py` › test_fit06_grade_do_fitily_no_formato_do_evo<br>`test_offline.py` › test_fit06_marcar_lead_nova_com_origem_do_canal<br>`test_offline.py` › test_fit06_telefone_de_outra_pessoa_aluna_e_ex_aluna_nao_marca<br>`test_offline.py` › test_fit06_respostas_do_fitily<br>`test_offline.py` › test_fit06_age01_no_fitily_pelo_nosso_log<br>`test_offline.py` › test_fit06_orquestrador_usa_o_fitily_so_depois_da_virada<br>`test_offline.py` › test_fit06_grade_do_formulario_em_loja_que_nasceu_no_fitily<br>`express-sistema.test.js` › FIT-06 Cadastro Express na loja do Fitily<br>`express-sistema.test.js` › FIT-06 SoFIA: a data de nascimento | parcial: rotas do Flask sem teste (o CI não tem Flask); conferido no Fitily de testes |
| FIT-07 | Robô pelo Fitily só na loja que virou, nas mesmas formas do EVO; cobrança sem link; jobs só do EVO não rodam; ensaio nunca envia; na loja Fitily somem FREE antecedência, grade de fixas, bloqueio do app, chave do autenticador e a linha do EVO na Saúde, e a cobrança fica desligada | `fonte-robo.js`, `fitily-scraper.js`, `fitily-alunas.js`, `fitily-cobranca.js`, `fitily-assinatura.js`, `fitily-ensaio.js`, `agendamento_evo/run_ativas_foto.py`, `jobs-ativos.js`, `painel-whatsapp.js`, `painel-indicadores.js` | `fitily-robo.test.js` › FIT-07 o robô só lê do Fitily na loja que virou<br>`fitily-robo.test.js` › FIT-07 experimental do Fitily na forma da linha do EVO<br>`fitily-robo.test.js` › FIT-07 listas de alunas<br>`fitily-robo.test.js` › FIT-07 ausentes depois da virada<br>`fitily-robo.test.js` › FIT-07 cobrança:<br>`fitily-robo.test.js` › FIT-07 cobrança desligada<br>`fitily-robo.test.js` › FIT-07 ensaio nunca envia<br>`fitily-robo.test.js` › FIT-07 assinatura no Fitily<br>`test_offline.py` › test_fit07_foto_das_ativas_pelo_fitily_no_formato_do_evo<br>`test_offline.py` › test_fit07_grade_do_circuito_no_express_sem_evo<br>`test_offline.py` › test_fit07_ensaio_foto_do_fitily_so_no_arquivo_a_parte<br>`fitily-so-evo.test.js` › FIT-07 loja no Fitily: envios só do EVO<br>`fitily-so-evo.test.js` › FIT-07 loja no Fitily: telas sem FREE<br>`fitily-so-evo.test.js` › FIT-07 loja no Fitily: Saúde sem a linha<br>`fitily-so-evo.test.js` › FIT-07 loja no Fitily: na Saúde a leitura | parcial: os jobs inteiros (com WhatsApp) só na virada; leituras conferidas no Fitily de testes |
| FIT-08 | Migração das experimentais futuras na virada: simular não grava; sem telefone/e-mail fica para a recepção; nascimento padrão 01/01/2000 ignorado pelo robô; não marca em dobro | `agendamento_evo/evo_agendamento/fitily_migracao.py`, `agendamento_evo/migrar_experimentais_fitily.py`, `painel-fitily.js`, `painel-mensagens.js`, `fitily-alunas.js` | `test_offline.py` › test_fit08_migracao_das_experimentais_futuras<br>`test_offline.py` › test_fit08_lead_que_ja_existe_no_fitily_sem_nascimento<br>`fitily.test.js` › FIT-08 nascimento padrão | ✅ |
| FIT-09 | Assinaturas EVO × Fitily: lista quem assinou no EVO e está sem assinatura no Fitily (recepção marca à mão); só lê | `fitily-assinaturas-evo.js`, `painel-fitily.js`, `painel-mensagens.js` | `fitily-assinaturas-evo.test.js` › FIT-09 assinaturas EVO × Fitily<br>`fitily-assinaturas-evo.test.js` › FIT-09 assinaturas: planilha | ✅ |
| FIT-10 | Link do PAR-Q no fim da confirmação do agendamento, da confirmação da aula e das boas-vindas, só para quem está pendente; gerado uma vez e reaproveitado; recusa vira aviso no resumo | `fitily-parq.js`, `fitily-api.js`, `enviar_confirmacoes.js`, `scheduler.js`, `boas-vindas.js`, `fitily-scraper.js`, `mensagens.js`, `painel-whatsapp.js` | `fitily-parq.test.js` › FIT-10 PAR-Q: só na loja<br>`fitily-parq.test.js` › FIT-10 PAR-Q: Fitily recusou<br>`fitily-parq.test.js` › FIT-10 PAR-Q: as três mensagens | ✅ |
| FIT-11 | Resumo do dia mostra as aulas que terminaram sem chamada (Fitily, `attendance.taken`) | `resumo-dia.js` | `fitily-parq.test.js` › FIT-11 resumo do dia | ✅ |

## Indicadores e tags (`indicadores.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| IND-01 | Ativa = contrato vigente; trancada conta; tolerância de 7 dias | `ativas-dados.js`, `indicadores.js` | `indicadores-formulas.test.js` › IND-01 alunas ativas: mês em andamento<br>`indicadores-formulas.test.js` › IND-01 alunas ativas: quem venceu | ✅ |
| IND-02 | Agendamento anotado na hora; o mesmo em 2 h conta uma vez | `agendou-registro.js`, `ChatBot/sofia.ts` | `funil-agendamentos.test.js` › IND-02 funil: etiqueta trocada<br>`funil-agendamentos.test.js` › IND-02 funil: quem tem mais de 30<br>`funil-agendamentos.test.js` › IND-02 funil: agendamento conta mesmo sem<br>`funil-agendamentos.test.js` › IND-02 funil: o mesmo agendamento<br>`funil-agendamentos.test.js` › IND-02 IND-04 funil: agendamento antigo<br>`funil-agendamentos.test.js` › IND-02 Cadastro Express conta como Express | ✅ |
| IND-03 | Comparecimento = fez ÷ (fez + faltou) | `indicadores.js` | `indicadores-formulas.test.js` › IND-03 IND-04 funil: comparecimento | ✅ |
| IND-04 | "Conversaram" = quem escreveu no período; remarcação no 1º agendamento | `indicadores.js` | `indicadores-formulas.test.js` › IND-03 IND-04 funil: comparecimento<br>`funil-agendamentos.test.js` › IND-02 IND-04 funil: agendamento antigo | ✅ |
| IND-05 | Quem tem "Conversas da SoFIA" vê o Funil | `painel-base.js`, `painel-mensagens.js` | `perfis.test.js` › PAI-01..04 cada perfil | ✅ |
| IND-06 | O mês fecha no dia 9 e a foto não muda | `metas.js`, `painel-metas.js` | `metas.test.js` › IND-06 fechamento<br>`metas.test.js` › IND-06 tela de Metas<br>`datas.test.js` › IND-06 metas<br>`funil-agendamentos.test.js` › IND-06 metas: mês fechado | ✅ |
| IND-07 | Inadimplência = em atraso ÷ o que já venceu | `indicadores.js` | `indicadores-formulas.test.js` › IND-07 recebimentos | ✅ |
| TAG-01 | Entrar numa etapa tira a anterior | `contatos.js` | `contatos-mensagens.test.js` › TAG-01 tags do funil | ✅ |
| PAG-01 | Sábado por aula (R$ 35 para quem deu cada aula) a partir do mês escolhido | `pagamento/calculo.js`, `pagamento/config.js`, `pagamento/painel.js` | `pagamento-sabado.test.js` › PAG-01 sábado por aula: R$ 35<br>`pagamento-sabado.test.js` › PAG-01 sábado por aula: antes<br>`pagamento-sabado.test.js` › PAG-01 sábado por aula: mês inválido | ✅ |
| TAG-02 | Presença semanal: "Fez aula" / "sem presença" | `comparecimento.js` | — | ❌ |
| TAG-03 | Tag "0. Aluna" tira quem é só de Circuito (VIP fica); conferência tag × relatório | `auto-tag-alunas.js`, `planilha-aniversarios.js`, `conferencia-tag-aluna.js`, `painel-indicadores.js`, `agendamento_evo/run_ativas_foto.py` | `tag-aluna.test.js` › TAG-03 tag 0. Aluna<br>`tag-aluna.test.js` › TAG-03 conferência | ✅ |
| TAG-04 | Loja nova sai com Alunas/Ex-alunas automáticas ligada | `setup-novo-studio.sh`, `auto-tag-alunas.js` | `tag-aluna.test.js` › TAG-04 loja nova | ✅ |
| TAG-05 | Comprou contrato que ainda vai começar = "0. Aluna" no dia da compra | `agendamento_evo/run_ativas_foto.py`, `auto-tag-alunas.js`, `planilha-aniversarios.js`, `conferencia-tag-aluna.js` | `tag-aluna.test.js` › TAG-05 comprou contrato<br>`tag-aluna.test.js` › TAG-05 conferência<br>`test_offline.py` › test_tag05_comprou_contrato_para_depois | ✅ |

## Dados e segredos (`dados-e-segredos.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| DAD-01 | Segredo nunca escrito, pedido nem commitado | `.claude/hooks/bloquear-segredos.js` | `trava-segredos.test.js` › DAD-07 trava de segredos: barra | parcial: a trava só reconhece alguns formatos (achado R3) |
| DAD-02 | `.env`, `data/`, `SOFIA_DIR` e sessões fora do Git | `Experimental/.gitignore`, `.claude/hooks/bloquear-segredos.js` | `trava-segredos.test.js` › DAD-07 trava de segredos: barra<br>`trava-segredos.test.js` › DAD-07 trava de segredos: deixa passar | ✅ |
| DAD-03 | Dado pessoal e marcador de envio só no servidor | `Experimental/.gitignore` | `trava-segredos.test.js` › DAD-07 trava de segredos: barra | ✅ |
| DAD-04 | Teste usa cópia temporária | `testes/ajuda.js` | — | processo |
| DAD-05 | `.env` gravado só por `env-arquivo.js` | `env-arquivo.js` | `senha-evo.test.js` › DAD-05 .env: o valor lido<br>`senha-evo.test.js` › DAD-05 .env: linha repetida<br>`senha-evo.test.js` › DAD-05 PAI-03 no painel | ✅ |
| DAD-06 | Arquivo de estado é trocado de uma vez (`gravar-inteiro.js`) | `gravar-inteiro.js`, `ChatBot/sofia-listener.ts` | `envio-interrompido.test.js` › DAD-06 arquivo de estado<br>`envio-interrompido.test.js` › DAD-06 ENV-01 SOF-02 na SoFIA | parcial: arquivos de envio, campanhas e conversas; configurações simples ainda usam gravação direta |
| DAD-07 | A trava barra commit/push com segredo | `.claude/hooks/bloquear-segredos.js` | `trava-segredos.test.js` › DAD-07 trava de segredos: barra<br>`trava-segredos.test.js` › DAD-07 trava de segredos: deixa passar<br>`trava-segredos.test.js` › DAD-07 trava de segredos: no código | ✅ |
| DAD-08 | Valor vazio no processo não esconde o do .env | `env-arquivo.js`, `config.js`, `painel-mensagens.js` | `senha-evo.test.js` › DAD-08 valor que o processo recebeu vazio | ✅ |

## Demonstração (`demo.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| DEM-01 | Nada sai para a rede; nenhuma ação executa | `demo-guard.js` | `demonstracao.test.js` › DEM-01/02 demonstração<br>`demonstracao.test.js` › DEM-01 fora da demonstração | ✅ |
| DEM-02 | Pasta da SoFIA da demonstração dentro da instalação | `demo-dados.js` | `demonstracao.test.js` › DEM-01/02 demonstração | ✅ |
| DEM-03 | Dados fictícios; conversas reais só no servidor | `demo-dados.js`, `demo-conversas.js` | — | processo |
| DEM-04 | O teste de telas roda sobre a demonstração | `testes/tela/telas.js` | `telas.js` | ✅ |

## Publicar e atualizar (`deploy.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| DEP-01 | Push só na branch de trabalho; merge só com CI ✓ | `.claude/skills/subir-versao/SKILL.md`, `.github/workflows/ci.yml` | — | processo |
| DEP-02 | Servidores baixam só a marca `estavel` | `scripts/ramo-estavel.js` | `ramo-estavel.test.js` › DEP-02 baixa a "estavel" | ✅ |
| DEP-03 | `slimfit-atualizar` reinicia tudo; `--painel` só os painéis e deixa os outros pendentes para o próximo completo; botões no painel | `scripts/atualizar.js`, `scripts/atualizar-pendentes.js`, `atualizacao-painel.js` | `atualizar-pendentes.test.js` › DEP-03 atualizar: --painel<br>`atualizar-pendentes.test.js` › DEP-03 atualizar: a lista<br>`atualizar-pendentes.test.js` › DEP-03 painel | parcial: "fora do horário de envio" é orientação ao dono |
| DEP-04 | Nomes do PM2 vêm de `pm2-nomes.js` | `pm2-nomes.js` | — | ❌ |
| DEP-05 | Mudança que o dono nota → Novidades | `agendamento_evo/formulario_web/templates/implantacao.html` | — | processo |
| DEP-06 | Comandos simples, um por linha; nada de backup sem pedido | `scripts/atualizar.js` | — | processo |
| DEP-07 | Skills (subir-versao, conferir-pr, conferir-celular, nova-tela, textos-slimfit, revisar-prompt-sofia) e hooks (segredos, lembretes depois do git, limpeza) | `.claude/settings.json`, `.claude/hooks/depois-do-git.js`, `.claude/skills/conferir-pr/SKILL.md`, `scripts/revisar-prompt.js` | `skills-hooks.test.js` › DEP-07 skills<br>`skills-hooks.test.js` › DEP-07 hooks<br>`skills-hooks.test.js` › DEP-07 depois do commit<br>`skills-hooks.test.js` › DEP-07 revisar prompt | ✅ |
| DEP-08 | GitHub: CI em todo PR, rodada noturna com aviso, botão de prints com relógio fixo | `.github/workflows/ci.yml`, `.github/workflows/noturno.yml`, `.github/workflows/prints.yml`, `testes/tela/relogio-fixo.js` | `skills-hooks.test.js` › DEP-08 GitHub<br>`skills-hooks.test.js` › DEP-08 relógio fixo | parcial: o workflow em si só roda no GitHub; aqui se confere a montagem e o relógio |
| DEP-09 | Cache do navegador do WhatsApp até 100 MB; acima de 150 MB ao subir, apaga Cache e Code Cache sem tocar no login | `wa-cache-navegador.js`, `wa-client.js`, `ChatBot/sofia-listener.ts` | `wa-cache-navegador.test.js` › DEP-09 cache do navegador: apaga<br>`wa-cache-navegador.test.js` › DEP-09 cache do navegador: robô e SoFIA | ✅ |
| DEP-10 | Programas voltam sozinhos quando o servidor reinicia; nunca salva a lista vazia | `scripts/inicio-automatico.js`, `scripts/atualizar.js`, `setup-novo-studio.sh` | `inicio-automatico.test.js` › DEP-10 início automático: liga onde falta<br>`inicio-automatico.test.js` › DEP-10 início automático: o instalador liga | parcial: o systemd de verdade não é chamado nos testes |
| NOV-01 | Nova loja pelo painel: senha só na 1ª vez, chave depois, impressão digital, segredos em arquivo apagado; loja nova nasce no Fitily (chave do Fitily, sem EVO) | `nova-loja-remoto.js`, `nova-loja.js`, `painel-nova-loja.js`, `setup-novo-studio.sh`, `fonte-gestao.js` | `nova-loja-remoto.test.js` › NOV-01 nova loja: dados<br>`nova-loja-remoto.test.js` › NOV-01 nova loja: segredos<br>`nova-loja-remoto.test.js` › NOV-01 nova loja: diagnóstico<br>`nova-loja-remoto.test.js` › NOV-01 setup-novo-studio.sh: --segredos<br>`nova-loja-remoto.test.js` › NOV-01 nova loja: num servidor<br>`nova-loja-remoto.test.js` › NOV-01 setup-novo-studio.sh: nunca<br>`nova-loja-remoto.test.js` › NOV-01 nova loja: leitura<br>`nova-loja.test.js` › NOV-01 nova loja: o formulário<br>`nova-loja.test.js` › NOV-01 nova loja: endereço primeiro<br>`nova-loja.test.js` › NOV-01 nova loja: andamento<br>`nova-loja.test.js` › NOV-01 nova loja: só no painel<br>`nova-loja.test.js` › NOV-01 nova loja: na 1ª vez<br>`perfis.test.js` › PAI-01..04 cada perfil<br>`nova-loja.test.js` › NOV-01 nova loja: nasce no Fitily | parcial: o teste com servidor de verdade (SSH) só roda com `SF_TESTE_VPS` (Ubuntu em Docker) |
| NOV-02 | Endereço no DuckDNS (até 5 contas, tokens só no .env), apontado e conferido antes de instalar | `nova-loja-duckdns.js`, `nova-loja.js`, `painel-nova-loja.js` | `nova-loja.test.js` › NOV-02 duckdns: tokens só no .env<br>`nova-loja.test.js` › NOV-02 duckdns: até 5 contas; a tela mostra as salvas, uma linha em branco para adicionar e Excluir | parcial: o DuckDNS de verdade não é chamado nos testes |
| NOV-03 | Conferência no fim: https, --check, pm2, IA, Fitily (chave e origens pelo nome) ou 3 segmentos do EVO (só leitura), aquecimento ligado | `nova-loja-remoto.js`, `nova-loja.js`, `conferir-segmentos.js`, `painel-nova-loja.js`, `fitily-origens-padrao.js` | `nova-loja.test.js` › NOV-03 conferência: lê<br>`nova-loja.test.js` › NOV-03 conferência: o script<br>`nova-loja.test.js` › NOV-03 conferência: concluiu<br>`nova-loja.test.js` › NOV-03 conferência: --check que passa<br>`nova-loja.test.js` › NOV-03 conferência da loja no Fitily | parcial: o EVO e a Anthropic de verdade não são chamados nos testes |
| NOV-04 | Segunda loja ligada à SoFIA da primeira na instalação | `sofia-juntar-loja.js`, `nova-loja-remoto.js`, `nova-loja.js`, `painel-nova-loja.js` | `sofia-duas-lojas.test.js` › NOV-04 instalação: a 2ª loja<br>`sofia-duas-lojas.test.js` › NOV-04 conferência<br>`sofia-duas-lojas.test.js` › NOV-04 a SoFIA da pasta<br>`sofia-duas-lojas.test.js` › NOV-04 instalação: lojas com o mesmo nome<br>`nova-loja.test.js` › NOV-04 2ª loja com a SoFIA da outra loja | parcial: o pm2 do servidor não roda no teste |

## Testes (`testes.md`)

| Código | Regra | Onde | Teste | Cobertura |
|---|---|---|---|---|
| TST-01 | Teste nunca toca dado real (`ambienteIsolado`) | `testes/ajuda.js`, `testes/bloqueios.js` | — | processo |
| TST-02 | Regra nova → teste e linha nesta matriz | `docs/rastreabilidade.md`, `scripts/matriz.js`, `scripts/testar-alteracao.js` | `matriz.test.js` › TST-02 a matriz tem<br>`matriz.test.js` › TST-02 a matriz só cita<br>`matriz.test.js` › TST-02 a matriz: todo teste<br>`matriz.test.js` › TST-02 a matriz: o resumo | ✅ |
| TST-03 | Tela nova entra em `TELAS` | `testes/tela/telas.js` | — | processo |
| TST-04 | Porta de teste por `portaLivre()`, reservada entre os testes que rodam juntos | `testes/ajuda.js` | `portas-teste.test.js` › TST-04 portas de teste | ✅ |
| TST-05 | Teste instável: achar a causa | `testes/ajuda.js` | — | processo |
| TST-06 | Bateria completa antes do PR; CI ✓ | `.github/workflows/ci.yml` | — | processo |
| TST-07 | "Hoje" vem de `relogio.js`; teste fixa com `SF_AGORA` | `relogio.js` | `datas.test.js` › relógio | ✅ |
| TST-08 | Perfis: todas as rotas e cada perfil | `testes/unidade/perfis.test.js` | `perfis.test.js` › PAI-01..04 cada perfil<br>`permissoes.test.js` › PAI-01 PAI-02 usuário sem nenhuma permissão | ✅ |
| TST-09 | Telas a 1366 e 390 px, sem rolagem lateral | `testes/tela/telas.js` | `telas.js` | ✅ |
| TST-10 | Teste apaga a pasta temporária; o hook apaga os restos `sf-*` com mais de 2 h | `.claude/hooks/limpar-restos-teste.js`, `testes/ajuda.js` | `skills-hooks.test.js` › TST-10 limpeza | ✅ |

## Achados

Erros e lacunas encontrados. Cada um sai daqui quando for resolvido (com PR).

**Riscos no código**
- **R3** A trava de segredos só reconhece `NOME=valor` e chaves conhecidas; não pega JSON com chave privada fora de `data/` (DAD-01).
- **R4** Formulário: parte das senhas internas vai na URL (`?token=`), que pode ficar em log de servidor (AGE-06). O diagnóstico público foi fechado em 23/12/2026.
- **R5** GET que grava: abrir Metas fecha o mês (IND-06); `GET /logout`.
- **R6** ~47 respostas do painel mostram `e.message` (pode trazer caminho de arquivo ou saída do git).
- **R7** Telefone normalizado de 3 jeitos (`contatos.normTel`, `formularios.normTel`, `agendamentos.normalizarTelefone`) + ~20 "últimos 8 dígitos" soltos (ENV-07).
- **R8** Regras repetidas: horários padrão em `config.js` e `horarios.js`; tolerância de 7 dias no Python e em 5 lugares do JS (IND-01); identificação de navegador e versão reserva no robô e na SoFIA (SOF-04); dois `patch-wwebjs.js` diferentes.
- **R11** `painel-mensagens.js` e `painel-sofia.js` (~3 mil linhas cada) misturam rota, regra e HTML.
- **R12** IA, transcrição e envio real não têm simulação de teste (SOF-01, SOF-02).
- **R20** `renovar-contratos.js` não tira as trancadas no código (ENV-08); conferir se o segmento "Vencimento de Contrato Semana Atual" do EVO já as exclui.
- **R21** Código parado: `ChatBot/rota_book_sofia.py`, `escala-professoras.js` e `listar-contratos-vencendo.js` não são usados; `FORM_SLOTS_BUDGET` e `FORM_EXP_TTL` ignoram o `.env`; a fila do Express grava `canal:'express'` também para agendamentos da tela Conversas.
- **R18** A biblioteca do WhatsApp (`whatsapp-web.js`) não tem versão fixa: o `package.json` pede `#main` e o `package-lock.json` aponta outro repositório, então cada `npm install` (loja nova, ou `slimfit-atualizar` quando as dependências mudam) baixa a versão do dia — cada loja pode ficar com uma diferente. Sorocaba (26/11/2026) subiu sem as peças da biblioteca na página (ENV-09).
- **R22** Formulário rodando de cópia antiga separada (`/root/sf-form-<loja>`, repositório `sf-formularioexperimental`): não recebe as atualizações. Park Sul, 13/12/2026: depois da virada para o Fitily a SoFIA continuou marcando no EVO; trocado para rodar de `Experimental/src/agendamento_evo` (com o `.env` copiado). O `slimfit-atualizar` agora avisa. Conferir as outras lojas (`pm2 describe <loja>-form`).

**Regras de envio sem teste** — pedem separar a leitura do EVO da decisão, como foi feito
na cobrança (`inadimplentes.enfileirar`):
- **R13** Follow-up e no-show (FUP-01, FUP-02) leem o EVO pelo navegador.
- **R14** Contratos a vencer (ENV-02, `renovacoes-mes-grupo.js`) e renovação (ALU-01): navegador.
- **R15** FREE (AGE-04) está no Python e no JS.
- **R16** Campanhas da SoFIA (SOF-02) estão em TypeScript, sem bateria de testes.
- **R17** Trancada não recebe ausência nem vencimento (ENV-08): a regra está espalhada (`suspensoes.js` + cada job) e nenhum teste a confere.
- **R19** SoFIA de duas lojas (SOF-21): o horário da recepção das alunas (SoFIA calada) é um só para as duas lojas; e a lead que nunca agendou (sem etiqueta de loja) recebe a retomada só pelo número do Studio da loja principal.
- **R24** SoFIA de duas lojas (SOF-21): no Funil, "Conversaram" conta as conversas da loja pela etiqueta da unidade, que entra quando a lead escolhe a loja logo após a apresentação (decisão do dono, 19/12/2026); quem não respondeu a pergunta conta na principal. O resultado de uma campanha ("virou aluna") só aparece certo no painel da loja que criou a campanha.
