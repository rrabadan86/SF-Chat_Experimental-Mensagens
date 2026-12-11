---
name: revisar-prompt-sofia
description: Confere o prompt da SoFIA de uma loja contra as regras da SoFIA (SOF) e contra ele mesmo — preço fora da seção de preço, ferramenta que não existe, abertura, agendamento, mãe e filha, aluna contratada, links, diminutivos e exclamações nos exemplos — e devolve uma lista ✗/⚠/✓ com a correção pronta para colar. Use sempre que o dono mandar, pedir para mudar ou for colar um prompt numa loja.
---

# Revisar o prompt da SoFIA (antes de colar na loja)

O prompt de cada loja fica no servidor (`SOFIA_DIR`, editado em SoFIA → Configuração) e **não vai para o Git** (DAD). No repositório só ficam os modelos `ChatBot/sofia-prompt.default.txt` e `ChatBot/sofia-prompt.setorbueno.txt`. O Claude não acessa o servidor: o dono manda o texto (arquivo ou colado) e recebe de volta a revisão e o texto corrigido.

1. **Guardar o texto** que o dono mandou na pasta de rascunho da sessão (nunca no repositório).

2. **Conferidor automático**:
   ```
   node scripts/revisar-prompt.js <rascunho>/prompt-<loja>.txt
   ```
   Ele lê as ferramentas que a SoFIA tem de verdade em `ChatBot/sofia.ts` e aponta: ferramenta citada que não existe; abertura (o "Seja muito bem-vinda ao …" que a SoFIA usa se a IA pular — SOF-14); valor em R$ fora da seção de preço; duração em minutos (o fato fixo é "até 1 hora"); diminutivos e mais de um "!" nos exemplos quando o próprio prompt proíbe; mais de um WhatsApp da recepção; link do formulário sem `?origem=sofia`; link da grade digitado; agendar na mesma resposta e indicação só depois (SOF-15); mãe e filha com o telefone da outra pessoa (SOF-18); `chamar_recepcao` para aluna (SOF-17); pergunta sobre a aula antiga (SOF-13); grade antes da pergunta de horário; promoção vencida.

3. **Ler o prompt inteiro** (o script não entende sentido). Conferir à mão, com as regras de `.claude/rules/sofia.md`:
   - **Contradições**: duas seções dizendo coisas diferentes (ex.: duração, quantas alunas por turma, quem pode usar a promoção, valor no exemplo diferente do valor da seção de preço).
   - **Unidade certa**: nome da loja, endereço, Instagram, nutricionista/parcerias, professoras e horários são desta loja (prompt copiado de outra loja é o erro mais comum).
   - **Promessas sem fonte**: benefício, número ou condição que não está escrito em lugar nenhum do prompt — a SoFIA repete como verdade.
   - **Regras de negócio**: preço, promoção, fidelidade, multa, reposição — **não mudar sem perguntar** ao dono; só apontar o que está confuso ou contraditório.

4. **Responder ao dono** em português simples:
   - lista **✗ corrigir antes de colar** / **⚠ conferir** / **✓ ok**, com a linha e o trecho;
   - para cada ✗ e ⚠, o texto novo pronto (antes → depois);
   - o prompt inteiro corrigido num arquivo da pasta de rascunho (caminho completo), para ele colar em SoFIA → Configuração. Mudança no prompt vale na próxima mensagem — não precisa reiniciar.

5. **Modelo do repositório**: se a correção também vale para todas as lojas, propor a mudança em `ChatBot/sofia-prompt.default.txt` (e `.setorbueno.txt`) num PR, com o teste da regra (skill `subir-versao`).

Nunca escrever no prompt número de telefone, e-mail ou dado de aluna que não estava lá; nunca pedir ao dono chave ou senha.
