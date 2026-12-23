'use strict';
// DAD-06: grava num arquivo ao lado e troca de uma vez (rename). Se a máquina desligar ou o
// processo for reiniciado no meio, fica o arquivo ANTIGO inteiro — nunca pela metade. Arquivo de
// estado pela metade é lido como vazio: some a campanha, volta a mandar para quem já recebeu.
// Usado pelo robô, pelo painel e pela SoFIA.
const fs = require('fs');
const path = require('path');
let n = 0;
function gravarInteiro(arquivo, conteudo) {
  const tmp = `${arquivo}.${process.pid}.${++n}.tmp`;
  try {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(tmp, conteudo, 'utf8');
    fs.renameSync(tmp, arquivo);
  } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch (_) {} throw e; }
}
module.exports = { gravarInteiro };
