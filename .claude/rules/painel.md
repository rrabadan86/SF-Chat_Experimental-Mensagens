---
paths:
  - "Experimental/src/painel-*.js"
  - "Experimental/src/usuarios.js"
  - "Experimental/src/acessos.js"
  - "Experimental/src/auditoria.js"
  - "Experimental/src/push*.js"
  - "Experimental/src/unidades-rede.js"
  - "Experimental/src/config-unidade.js"
  - "Experimental/src/atualizacao-painel.js"
  - "Experimental/src/slimclub*.js"
  - "Experimental/src/formularios*.js"
---

# Painel (rotas, perfis, telas)

Node `http` puro, sem framework. Todas as rotas passam por `painel-mensagens.js`;
cada aba monta o HTML no servidor (`painel-<aba>.js`), com o kit de `painel-base.js`.

## Perfis e permissões (conferidos NO SERVIDOR)
- **PAI-01** Toda rota exige login, menos as públicas: `/login`, `/logout`, `/unidades`, `/termos`, `/privacidade`, `/midia-publica`, `/auth/google*`, `/slimclub*`, `/SlimClubCadastro*`, `/formulario/*`, `/entrar-rede` (chegada de outra unidade, PAI-17), manifesto, `sw.js` e ícones. Rota pública fica **antes** de `const sess = usuarioDaReq(req)`.
- **PAI-02** Rota nova = regra em `telaDaUrl` e, nas abas SoFIA/WhatsApp, em `sofiaRotaPermitida` / `msgRotaPermitida`. Esconder o botão não basta. `testes/unidade/permissoes.test.js` lê as rotas do código e falha se alguma abrir sem permissão.
- **PAI-03** Admin vê tudo. Só admin: Perfis, `/sistema/*` (atualizar), `/config-unidade/*` (copiar configuração) e salvar credenciais/`.env`.
- **PAI-04** As permissões por tela são as de `usuarios.js` (`TELAS`); chave desconhecida é descartada ao salvar.
- **PAI-05** Login: 10 erros em 15 min (por IP e por usuário) bloqueiam; sessão em cookie `HttpOnly` + `SameSite=Lax`, assinada; o admin pode encerrar sessões. **Redefinir a senha ou excluir o usuário encerra as sessões abertas dele**; criar a própria senha encerra as outras. O IP do limite é o último do `X-Forwarded-For` (`scIp`).
- **PAI-06** Ação que grava registra quem fez em `auditoria.registrar(usuario, acao, alvo, detalhe)`.

## Como as telas são feitas
- **PAI-07** Todo dado que vai para o HTML passa por `esc()`. Nada de montar HTML com texto do usuário sem escapar. Dado dentro de `<script>`: `jsonScript(dado)` (nunca `JSON.stringify` puro — um `</script>` no nome vira código); dado dentro de `confirm()` num atributo: `confirm(${esc(JSON.stringify(texto))})` (apóstrofo no nome fazia o formulário seguir sem perguntar). Planilha exportada: `celula()` de `planilha.js` (nome que começa com `=` rodava como fórmula no Excel).
- **PAI-08** Use as peças de `painel-base.js` (`chrome`, `uiTopo`, `uiChips`, `uiDatas`, `infoI`, subnavs) antes de criar outra. Padrão visual e peças: `visual.md`.
- **PAI-09** Ação por `fetch` responde JSON `{ ok, erro }`; formulário clássico responde 303 de volta à tela com `?ok=` / `?erro=`.
- **PAI-10** Demonstração: nenhum POST executa (`demoBloqueado`) — regras em `demo.md`.
- **PAI-11** Tela nova entra em `TELAS` de `testes/tela/telas.js` (ver `testes.md`).
- **PAI-12** Usuário criado em Perfis (ou com a senha redefinida pelo admin) **cria a própria senha no primeiro acesso**: até trocar, o servidor só abre `/trocar-senha` e sair (o resto vai para lá ou dá 403). Senha nova: 8+ caracteres, diferente da recebida e do usuário. O admin do sistema (`PAINEL_SENHA` do `.env`) não entra nessa regra. Fonte: `usuarios.js` (`trocarSenha`, `trocarPropriaSenha`). (decisão do dono, 26/11/2026)
- **PAI-13** O **Log de envios de hoje** mostra no topo os envios automáticos que falharam ou não rodaram — a mesma lista do cartão "Envios automáticos" da Saúde, com o mesmo **▶️ Rodar agora**. Na Saúde, a tabela "Ver todos os horários" tem o **▶️ Rodar agora em toda linha**, mesmo sem falha, para forçar o envio na hora (pedido do dono, 14/12/2026). Fonte única: `envios-auto.js`. (pedido do dono, 09/12/2026)
- **PAI-14** Slim Club desligado na unidade: `SLIMCLUB_DESLIGADO=1` no `Experimental/.env` (e reiniciar o painel) tira a aba de todos (admin também) e as páginas públicas (`/slimclub`, `/SlimClubCadastro`) e `/clube` respondem 404 "não está disponível nesta unidade". Os dados ficam guardados; tirar a linha religa. Fonte: `slimclub.desligado()`. (pedido do dono, 10/12/2026: Guará, Lago Norte e Sorocaba)
- **PAI-15** Menu lateral: `PAINEL_MENU_LATERAL=1` no `Experimental/.env` (e reiniciar o painel) troca o menu de abas por um menu à esquerda com as **mesmas telas e permissões** (`navLateral`/`pesLateral` em `painel-base.js`): grupos SoFIA, WhatsApp do Studio, Indicadores e Formulários e clube, abrindo só o grupo da tela atual — título do grupo numa faixa cinza mais escura e os itens recuados com uma linha guia (opção A, escolhida pelo dono em 10/12/2026); Saúde, Perfis e Notificações no pé; as sub-abas que viraram itens do menu somem da tela; em tela com menos de **1180 px** (notebook pequeno, tablet) fica à esquerda uma **barra fina de ícones** (SoFIA, WhatsApp, Indicadores, Formulários; Saúde, Perfis e Mais embaixo) e tocar num grupo abre o menu completo por cima com aquele grupo aberto (`trilhoLateral`; opção B, escolhida pelo dono em 11/12/2026); no **celular** (até 760 px) é **estilo app** (aprovado pelo dono em 10/12/2026): topo branco com a unidade, as abas sublinhadas da parte aberta e uma **barra de abas embaixo** — SoFIA, WhatsApp, Indicadores e Mais (abre o menu completo), item aberto numa pílula verde-clara (`abasCelular`); na conversa aberta a barra e as abas de cima somem; na SoFIA o celular mostra só as abas Conversas, Contatos, Tags e Campanhas (as outras pelo Mais) e a tela de Conversas fica compacta — sem o título, situação em três botões numa linha só, filtros num botão ⚙️ ao lado da busca e lista em linhas brancas (aprovado pelo dono em 10/12/2026), também no **computador**, com a lista numa coluna de 340 px ao lado da conversa (aprovado pelo dono em 10/12/2026); o conteúdo usa a largura ao lado do menu (Cadastro Express em duas colunas). Telas conferidas com `telas.js --lateral --largura=1181` e `--largura=1248`. O painel continua abrindo em SoFIA → Conversas. Sem a linha, nada muda; o instalador já põe a linha em loja nova. (aprovado pelo dono, 10/12/2026)
- **PAI-17** **🔀 Trocar de unidade** (`troca-unidade.js`, tela `/trocar-unidade`): o admin vai para qualquer unidade de Perfis → Unidades; os outros usuários só para as unidades **marcadas no cadastro deles** (Perfis → Usuários → "Pode trocar para estas unidades"); nada marcado = o botão não aparece e a tela dá 403. Com a mesma **chave da rede** (`REDE_CHAVE` no `Experimental/.env`, gerada ou colada pelo admin em Perfis → Unidades; a tela só a mostra na hora de gerar) a pessoa entra na outra unidade **sem digitar a senha**: bilhete assinado, vale 60 s e uma vez só (os usados ficam em `data/rede-bilhetes-usados.json`, valendo também depois de reiniciar), conferido pelo destino (para ele, de origem que está na lista dele, usuário com o mesmo nome lá **liberado nos dois lados** — o de lá também marcado para voltar à unidade de origem, senão pode ser outra pessoa com o mesmo nome (decisão do dono, 18/12/2026); valem as permissões de lá; admin só entra como admin se veio como admin, e o admin de lá só abre para quem veio como admin; quem ainda vai criar a senha passa pelo login). Recusado ou sem chave → login normal. (pedido do dono, 17/12/2026)
- **PAI-16** O **Log de envios** mostra, em cada dia, os **envios automáticos que rodaram**: última vez, quantas vezes e o resultado — quantas mensagens saíram, o erro, ou **"nada a enviar"** com o motivo que o job escreveu (ninguém ausente, sem experimental…). O scheduler anota cada job em `jobs-resultado.js` (`data/jobs-resultados.json`, 14 dias, sem nome nem telefone de ninguém). (pedido do dono, 14/12/2026)

Indicadores e suas contas: `indicadores.md`. Dados e segredos: `dados-e-segredos.md`.
