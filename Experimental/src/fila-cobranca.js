'use strict';
// Fila de cobrança (data/cobranca-outbox.jsonl): o robô põe, a SoFIA envia. A SoFIA tira a fila do
// arquivo e manda uma por vez (10–13 s cada). Enquanto manda, o que falta fica num arquivo ao lado
// (.proc): se ela reiniciar no meio, volta para a fila (antes se perdia — e o aviso de app reativado
// ninguém repõe); e o robô vê quem ainda está por sair (COB-01: rodar a cobrança de novo nessa hora
// punha a mesma aluna duas vezes).
const fs = require('fs');
const path = require('path');
const { gravarInteiro } = require('./gravar-inteiro');

const linhasDe = (arq) => { try { return fs.readFileSync(arq, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean); } catch (_) { return []; } };
function emEnvio(outbox) {
  const base = path.basename(outbox) + '.';
  try { return fs.readdirSync(path.dirname(outbox)).filter((f) => f.startsWith(base) && f.endsWith('.proc')).map((f) => path.join(path.dirname(outbox), f)); } catch (_) { return []; }
}
// Na subida da SoFIA: o que ficou por enviar volta para a fila. Quantas linhas voltaram.
function recuperar(outbox) {
  let n = 0;
  for (const arq of emEnvio(outbox)) {
    const ls = linhasDe(arq);
    if (ls.length) fs.appendFileSync(outbox, ls.join('\n') + '\n', 'utf8');
    fs.rmSync(arq, { force: true });
    n += ls.length;
  }
  return n;
}
// Tira a fila do arquivo. concluir(linha) = resolvida (enviada, descartada ou devolvida à fila).
function pegar(outbox) {
  const tmp = `${outbox}.${process.pid}.${Date.now()}.proc`;
  fs.renameSync(outbox, tmp); // atômico: novas gravações vão para um arquivo novo
  const linhas = linhasDe(tmp), falta = linhas.slice();
  const gravar = () => { if (falta.length) gravarInteiro(tmp, falta.join('\n') + '\n'); else fs.rmSync(tmp, { force: true }); };
  if (!falta.length) gravar();
  return { linhas, concluir(linha) { const i = falta.indexOf(linha); if (i >= 0) { falta.splice(i, 1); gravar(); } } };
}
// Tudo o que ainda não saiu: na fila e em envio. (A fila antes: se a SoFIA a pegar neste instante, aparece no .proc.)
function pendentes(outbox) {
  const ls = linhasDe(outbox);
  for (const arq of emEnvio(outbox)) ls.push(...linhasDe(arq));
  return ls.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
}
module.exports = { recuperar, pegar, pendentes };
