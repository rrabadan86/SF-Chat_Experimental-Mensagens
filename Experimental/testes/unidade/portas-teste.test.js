// TST-04: testes que sobem servidor ao mesmo tempo nunca recebem a mesma porta — a reserva
// vale entre processos (CI de 14/12/2026: dois testes com a mesma porta, um falou com o
// painel do outro e "não conseguiu entrar" com nenhum usuário).
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const path = require('path');
const { portaLivre, reservar, FAIXA_PORTAS } = require('../ajuda');

test('TST-04 portas de teste: sorteadas na faixa própria, sem repetir, e reservadas para os outros processos', async () => {
  const ps = [];
  for (let i = 0; i < 25; i++) ps.push(await portaLivre());
  assert.strictEqual(new Set(ps).size, ps.length, 'nenhuma porta repetida');
  assert.ok(ps.every(p => p >= FAIXA_PORTAS[0] && p <= FAIXA_PORTAS[1]));
  const ajuda = path.resolve(__dirname, '..', 'ajuda.js');
  const outro = execFileSync(process.execPath, ['-e', `const a=require(${JSON.stringify(ajuda)}); console.log(JSON.stringify(${JSON.stringify(ps)}.map(p => a.reservar(p))))`], { encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(outro), ps.map(() => false), 'outro processo não consegue reservar as mesmas portas');
  assert.strictEqual(reservar(ps[0]), false, 'nem o mesmo processo reserva duas vezes');
});
