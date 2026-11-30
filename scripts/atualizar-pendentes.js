/**
 * Quem reiniciar numa atualização (scripts/atualizar.js).
 *
 * Problema (Sorocaba, 30/11/2026): "slimfit-atualizar --painel" baixa o código novo e
 * reinicia só os painéis; depois, o "slimfit-atualizar" completo dizia "já estava
 * atualizado" e NÃO reiniciava o robô, a SoFIA e o formulário — que ficavam rodando a
 * versão antiga sem ninguém saber. Agora cada pasta guarda quem ainda não foi
 * reiniciado desde a última mudança de código (.git/slimfit-pendentes.json, fora do
 * Git) e o próximo completo reinicia esses também.
 */
const fs = require('fs');
const path = require('path');

const arquivo = (raiz) => path.join(raiz, '.git', 'slimfit-pendentes.json');
function ler(raiz) {
  try { const a = JSON.parse(fs.readFileSync(arquivo(raiz), 'utf8')); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}
function gravar(raiz, nomes) {
  try { fs.writeFileSync(arquivo(raiz), JSON.stringify([...new Set(nomes)])); } catch (_) { /* sem .git gravável: segue sem memória */ }
}

/**
 * → { reiniciar: [...], pendentes: [...] }
 * procs: processos do PM2 desta pasta; pendentes: os que estavam na versão antiga;
 * mudou: o código mudou agora; soPainel: --painel; forcar: --forcar.
 */
function decidir({ procs, pendentes = [], mudou = false, soPainel = false, forcar = false }) {
  let pend = pendentes.filter((n) => procs.includes(n));
  if (mudou) pend = [...new Set([...pend, ...procs])];
  const podeAgora = soPainel ? procs.filter((n) => /painel/.test(n)) : procs;
  const reiniciar = forcar ? podeAgora.slice() : podeAgora.filter((n) => pend.includes(n));
  return { reiniciar, pendentes: pend.filter((n) => !reiniciar.includes(n)) };
}

module.exports = { decidir, ler, gravar, arquivo };
