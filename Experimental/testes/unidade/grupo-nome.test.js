// GRP-03: o grupo é achado pelo nome sem ligar para acento, traço (– — -), espaço a
// mais ou caractere invisível (vem junto quando se copia o nome do WhatsApp).
// Em 01/12/2026 o resumo mensal da Sorocaba falhou com "Grupo não encontrado" com o
// nome "igual" ao do WhatsApp.
const test = require('node:test');
const assert = require('node:assert');
const wa = require('../../src/wa-client');

const GRUPOS = [
  { id: '1@g.us', name: 'Slimfit Sorocaba - Professores' },
  { id: '2@g.us', name: 'Slimfit Sorocaba - Alunas' },
  { id: '3@g.us', name: 'Circuito Slim 💪' },
];

test('GRP-03 acha o grupo com invisíveis, traço longo, NBSP e caixa diferente', () => {
  for (const nome of [
    'Slimfit Sorocaba - Professores',
    '‪Slimfit Sorocaba - Professores‬',
    'Slimfit Sorocaba – Professores',
    'slimfit  sorocaba-professores',
    'Slimfit Sorocaba - Professôres‎',
  ]) {
    const g = wa.escolherGrupo(GRUPOS, nome);
    assert.ok(g, 'não achou: ' + JSON.stringify(nome));
    assert.strictEqual(g.id, '1@g.us');
  }
});

test('GRP-03 parte do nome ainda acha; nome de outro grupo não confunde', () => {
  assert.strictEqual(wa.escolherGrupo(GRUPOS, 'Circuito Slim').id, '3@g.us');
  assert.strictEqual(wa.escolherGrupo(GRUPOS, 'Slimfit Sorocaba - Alunas').id, '2@g.us');
  assert.strictEqual(wa.escolherGrupo(GRUPOS, 'Grupo que não existe'), null);
  assert.strictEqual(wa.escolherGrupo(GRUPOS, ''), null);
});

test('GRP-03 sem achar, o erro mostra os nomes parecidos e quantos grupos o robô vê', () => {
  const e = wa.erroGrupoNaoAchado('Slimfit Sorocaba Professoras', GRUPOS);
  assert.match(e.message, /^Grupo não encontrado: Slimfit Sorocaba Professoras/);
  assert.match(e.message, /parecidos no WhatsApp: "Slimfit Sorocaba - Professores"/);
  assert.match(e.message, /o robô vê 3 grupos/);
  assert.match(wa.erroGrupoNaoAchado('X', []).message, /vê 0 grupos — confira se o número do robô está no grupo/);
});
