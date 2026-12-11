---
name: textos-slimfit
description: Como escrever ou reescrever texto que a aluna ou a lead vai ler — mensagens do robô (confirmação, follow-up, retomada, cobrança, aniversário), campanhas da SoFIA, avisos e o formulário da aula experimental — no tom do SlimFit e dentro das regras de envio. Diagnostica o pedido antes, só afirma o que dá para provar, uma ação por mensagem e sem cara de texto de robô. Use sempre que o dono pedir um texto novo, uma campanha ou mudar um texto existente.
---

# Textos do SlimFit (WhatsApp e formulário)

Adaptado dos guias `copywriting`, `sms` (parte de WhatsApp) e `cro` (formulários) de coreyhaines31/marketingskills (licença MIT), para o nosso caso: WhatsApp Web (robô e SoFIA), público feminino de estúdio premium, regras de envio próprias. Onde este guia e uma regra de `.claude/rules/` discordarem, **vale a regra**.

## Antes de escrever
- **Onde o texto mora**: mensagens do robô → padrão em `Experimental/src/mensagens.js` (`CATALOGO`), editadas por loja no painel (WhatsApp → Envios automáticos, gravadas em `data/mensagens.json`, fora do Git); campanha da SoFIA → SoFIA → Campanhas; fala da SoFIA → prompt da loja (skill `revisar-prompt-sofia`); formulário → `Experimental/src/agendamento_evo/formulario_web/templates/index.html`.
- **Marcadores**: use só os que aquele texto já aceita (`{nome}`, `{studio}`, `{horario}`, `{quando}`… — veja `EXEMPLOS` e o `CATALOGO` em `mensagens.js`). Marcador que o texto não conhece sai cru para a aluna.
- **Regras de envio não mudam por causa do texto**: horário, quem recebe, quantas vezes, segunda mensagem e janela são regras de `.claude/rules/envio.md` (ENV, CONF, FUP, RET, COB, GRP) e da SoFIA (SOF-02 teto de campanha, SOF-12 aquecimento). Texto pede só texto; mudar regra é perguntar ao dono.
- **Tom**: o da marca, igual ao prompt da loja (seção TOM E TAMANHO de `ChatBot/sofia-prompt.default.txt`): consultora acolhedora de estúdio premium; sem gíria nem diminutivo (aula, horário, vaga, momento — não "aulinha", "minutinhos"); no máximo **um** "!" e **um** emoji por mensagem; negrito com `*asteriscos*`; nunca CAIXA ALTA para ênfase.

## Diagnóstico (diga em uma linha antes de escrever)
| Caso | O que veio | O que fazer |
|---|---|---|
| **A. Do zero** | Um pedido curto ("faz uma campanha de fim de ano") | Montar a mensagem a partir dos fatos da loja. Liberdade no ângulo, **nunca nos fatos**: nada de número, resultado ou depoimento inventado |
| **B. Texto do dono** | Um rascunho com o jeito dele | **Manter** o argumento e as palavras dele; consertar só o que atrapalha (ação escondida, frase longa, tom fora da marca) |
| **C. Ajuste pontual** | "Troca essa frase" | Mudar **só** aquilo; devolver o resto igual |

Antes de entregar, para cada mudança: ficou melhor de um jeito que dá para explicar, ou só diferente? Se só diferente, volte.

## Regras do texto
1. **Só o que dá para provar.** Preço, promoção, validade, duração ("até 1 hora"), turma ("no máximo 9 alunas") vêm do prompt da loja ou do dono. Condição não some da frase ("1 mês grátis **na contratação até 31/12**", nunca só "1 mês grátis"). Sem o dado → `[FALTA: …]` e pergunte.
2. **Uma ação por mensagem**, dita com todas as letras: "Pode confirmar sua presença?", "Responda com o melhor horário". Duas perguntas na mesma mensagem = a aluna responde uma só.
3. **Curto**: WhatsApp lido no celular — até 3 a 4 linhas por bloco; a ação na última linha. Quem fala aparece logo no começo ("Aqui é do {studio}").
4. **As três perguntas** para cada frase: dá para imaginar? Dá para provar? Outro estúdio escreveria igualzinho? Duas ou três "sim/sim/não" → fica; senão reescreva a partir dos fatos.
5. **Pessoal sem forçar**: `{nome}` no começo basta; nada de intimidade falsa ("amiga!", "miga").

## Sem cara de texto de robô (não escrever)
- "Não é X, é Y" / "Não é só X, mas Y" — diga Y direto, com o motivo.
- Lista de negações ("sem fila, sem espera, sem complicação") — diga o que acontece.
- Pergunta que a própria frase responde ("O resultado? Mais disposição.").
- Aberturas prontas: "No mundo corrido de hoje", "Que tal transformar…", "Chegou a hora de…".
- Travessão (—) em mensagem curta; três adjetivos seguidos; elogio empilhado ("incrível, maravilhoso e transformador").
- Leia em voz alta: se soar como propaganda de rádio, reescreva.

## WhatsApp: proteger o número
- Bloqueio e denúncia derrubam a reputação do número (pode desconectar ou limitar). Por isso: mensagem que a pessoa espera, de quem ela conhece, com motivo claro.
- Nada de link encurtado desconhecido, muitos links, CAIXA ALTA ou "URGENTE".
- Campanha: respeita teto, janela e pausa (SOF-02) e espera o aquecimento (SOF-12); quem pediu para não receber ou está "sem interesse" fica de fora (regras de RET e das campanhas).
- Primeira mensagem para quem nunca falou com o número: apresente-se e diga por que está escrevendo.

## Formulário da aula experimental
- **Cada campo custa** inscrições: peça só o que o agendamento usa; explique por que pede o que não é óbvio (ex.: data de nascimento quando o sistema da loja exige — FIT-06).
- **Rótulo em cima do campo** (não só o texto cinza dentro); telefone com DDD e exemplo do formato.
- **Erro diz o que fazer** ("Confira o e-mail: falta o @"), no campo certo, sem apagar o que já foi digitado; bloqueio de "uma experimental por pessoa" (AGE-01) explica o próximo passo.
- **Botão diz o que acontece** ("Agendar minha aula experimental"), não "Enviar".
- **Depois de enviar**: o que vem agora (dia, hora, endereço, "você vai receber a confirmação no WhatsApp").
- Celular primeiro: conferir a 390 px (VIS-07, skill `conferir-celular`).

## Entrega
- Para cada texto principal: **2 ou 3 opções**, cada uma com uma linha de por que funciona; a recomendada primeiro.
- Diga **onde colar** (tela do painel) e quais marcadores usa. Texto padrão do repositório (`mensagens.js`, formulário) só muda por PR e com o ok do dono — mudar o texto que todas as lojas recebem é decisão dele.
- Nunca mandar a mensagem: quem envia é o robô ou a SoFIA, pelas regras (ENV-01, ENV-02).
