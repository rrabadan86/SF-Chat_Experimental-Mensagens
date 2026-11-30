// DEP-03: "--painel" reinicia só os painéis; os outros (robô, SoFIA, formulário) ficam
// marcados como "na versão anterior" e o próximo slimfit-atualizar completo reinicia
// esses mesmo sem código novo (Sorocaba, 30/11/2026: dizia "já estava atualizado").
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { decidir, ler, gravar } = require('../../../scripts/atualizar-pendentes');

const PROCS = ['sorocaba-painel', 'sorocaba-exp', 'sorocaba-sofia', 'sorocaba-form'];

test('DEP-03 atualizar: --painel deixa robô/SoFIA/formulário pendentes e o completo seguinte reinicia esses sem código novo', () => {
  // código mudou + --painel: reinicia só o painel; o resto fica pendente
  let r = decidir({ procs: PROCS, mudou: true, soPainel: true });
  assert.deepStrictEqual(r.reiniciar, ['sorocaba-painel']);
  assert.deepStrictEqual(r.pendentes, ['sorocaba-exp', 'sorocaba-sofia', 'sorocaba-form']);
  // completo depois, sem código novo: reinicia os pendentes (não o painel, que já está em dia)
  r = decidir({ procs: PROCS, pendentes: r.pendentes, mudou: false });
  assert.deepStrictEqual(r.reiniciar, ['sorocaba-exp', 'sorocaba-sofia', 'sorocaba-form']);
  assert.deepStrictEqual(r.pendentes, []);
  // nada pendente e nada novo: ninguém reinicia
  assert.deepStrictEqual(decidir({ procs: PROCS, mudou: false }).reiniciar, []);
  // código novo, completo: todos
  assert.deepStrictEqual(decidir({ procs: PROCS, mudou: true }).reiniciar, PROCS);
  // --forcar reinicia mesmo sem nada; --painel --forcar só os painéis
  assert.deepStrictEqual(decidir({ procs: PROCS, forcar: true }).reiniciar, PROCS);
  assert.deepStrictEqual(decidir({ procs: PROCS, forcar: true, soPainel: true }).reiniciar, ['sorocaba-painel']);
  // processo que sumiu do PM2 sai da lista
  assert.deepStrictEqual(decidir({ procs: ['sorocaba-painel'], pendentes: ['velho-exp'] }).pendentes, []);
});

test('DEP-03 atualizar: a lista de pendentes fica em .git/slimfit-pendentes.json (fora do Git) e some quando zera', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pend-'));
  try {
    fs.mkdirSync(path.join(raiz, '.git'));
    assert.deepStrictEqual(ler(raiz), [], 'sem arquivo: ninguém pendente');
    gravar(raiz, ['sorocaba-exp', 'sorocaba-exp', 'sorocaba-sofia']);
    assert.deepStrictEqual(ler(raiz), ['sorocaba-exp', 'sorocaba-sofia']);
    gravar(raiz, []);
    assert.deepStrictEqual(ler(raiz), []);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('DEP-03 painel: "Atualizar só o painel" (Saúde → Versão do sistema) roda o slimfit-atualizar --painel', () => {
  const at = require('../../src/atualizacao-painel');
  assert.match(at.comando(true), /scripts\/atualizar\.js' --painel >/);
  assert.doesNotMatch(at.comando(false), /--painel/);
});
