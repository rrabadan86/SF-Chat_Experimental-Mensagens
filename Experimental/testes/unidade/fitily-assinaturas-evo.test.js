// FIT-09: Assinaturas EVO × Fitily — só lê os dois e monta a lista para a recepção marcar
// à mão no Fitily quem já assinou no EVO (pedido do dono, 13/12/2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', 'src');
const ass = require(path.join(SRC, 'fitily-assinaturas-evo.js'));

const HOJE = '2026-12-13';
const evo = [
  { idMember: 1, firstName: 'Ana', lastName: 'Teste', memberships: [
    { idMemberMembership: 11, name: 'SLIMFIT 3X', startDate: '2026-10-01T00:00:00', endDate: '2027-03-31T00:00:00', signedTerms: true, acceptanceDate: '2026-10-02T10:00:00' },
    { idMemberMembership: 10, name: 'SLIMFIT 2X', startDate: '2026-01-01', endDate: '2026-06-30', signedTerms: false } ] }, // vencido: fora
  { idMember: 2, firstName: 'Bia', lastName: 'Exemplo', memberships: [{ idMemberMembership: 21, name: 'SLIMFIT 2X', startDate: '2026-11-01', endDate: '2027-04-30', signedTerms: false }] },
  { idMember: 3, firstName: 'Carla', lastName: 'Modelo', memberships: [{ idMemberMembership: 31, name: 'SLIMFIT 3X', startDate: '2026-09-01', endDate: '2027-02-28', signedTerms: true }] },
  { idMember: 4, firstName: 'Dora', lastName: 'Sem Fitily', memberships: [{ idMemberMembership: 41, name: 'SLIMFIT 2X', startDate: '2026-09-01', endDate: '2027-02-28', signedTerms: true }] },
  { idMember: 5, firstName: 'Eva', lastName: 'Sem Campo', memberships: [{ idMemberMembership: 51, name: 'SLIMFIT 2X', startDate: '2026-09-01', endDate: '2027-02-28' }] },
];
const ct = (id, evoId, st, ini = '2026-09-01') => ({ contractId: id, evoId, planName: 'X', startDate: ini, endDate: '2027-03-31', cancelledAt: null, acceptance: { status: st } });
const fitily = [
  { evoId: 1, name: 'Ana Teste', contracts: [ct('c1', 11, 'not_requested', '2026-10-01')] },
  { evoId: 2, name: 'Bia Exemplo', contracts: [ct('c2', 21, 'pending', '2026-11-01')] },
  { evoId: 3, name: 'Carla Modelo', contracts: [ct('c3', null, 'signed', '2026-09-01')] },   // casa pelo início
  { evoId: 5, name: 'Eva Sem Campo', contracts: [ct('c5', 51, 'not_requested')] },
];

test('FIT-09 assinaturas EVO × Fitily: separa marcar, não assinou, conferir e ok', () => {
  const r = ass.cruzar(evo, fitily, HOJE);
  const de = (n) => r.itens.find(i => i.nome === n);
  assert.strictEqual(r.itens.filter(i => i.nome === 'Ana Teste').length, 1, 'só o contrato valendo hoje');
  assert.strictEqual(de('Ana Teste').lista, 'marcar');
  assert.strictEqual(de('Ana Teste').aceiteEvo, '2026-10-02');
  assert.strictEqual(de('Bia Exemplo').lista, 'naoAssinou');
  assert.strictEqual(de('Carla Modelo').lista, 'ok');
  assert.strictEqual(de('Dora Sem Fitily').lista, 'conferir');
  assert.strictEqual(de('Eva Sem Campo').lista, 'conferir');
  assert.deepStrictEqual(r.totais, { marcar: 1, naoAssinou: 1, conferir: 2, ok: 1 });
});

test('FIT-09 assinaturas: planilha para o Excel, sem telefone nem e-mail; só lê e nunca grava', async () => {
  const r = ass.cruzar(evo, fitily, HOJE);
  const c = ass.csv('marcar', r);
  assert.ok(c.startsWith('﻿') && c.includes(';'));
  assert.match(c, /Ana Teste;1;SLIMFIT 3X;01\/10\/2026;31\/03\/2027;sim;02\/10\/2026;sem pedido de assinatura/);
  assert.ok(!/Bia/.test(c), 'só a lista pedida');
  const pedidos = [];
  const evoFalso = { configurado: () => true, paginado: async (rota, params) => { pedidos.push(['EVO', rota, params]); return evo; } };
  const fitFalso = { chave: () => 'ffk_x', alunas: async () => { pedidos.push(['FIT', '/students']); return fitily; } };
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sf-')), arq = path.join(tmp, 'fitily-assinaturas-evo.json');
  try {
    const o = await ass.rodar({ evo: evoFalso, fitily: fitFalso, hoje: HOJE, arq });
    assert.ok(o.ok && o.totais.marcar === 1);
    assert.deepStrictEqual(pedidos.map(p => p[0] + ' ' + p[1]), ['EVO /api/v1/members', 'FIT /students']);
    assert.ok(!/telefone|phone|email/i.test(fs.readFileSync(arq, 'utf8')), 'sem telefone nem e-mail no arquivo');
    const erro = await ass.rodar({ evo: { configurado: () => false }, fitily: fitFalso, hoje: HOJE, arq });
    assert.ok(!erro.ok && /EVO/.test(erro.erro));
    assert.strictEqual(ass.ultima(arq).totais.marcar, 1, 'com erro, a comparação anterior fica (e a tela mostra o erro)');
    assert.ok(ass.ultima(arq).erro);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const src = fs.readFileSync(path.join(SRC, 'fitily-assinaturas-evo.js'), 'utf8');
  assert.ok(!/method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(src) && !/_pedido\(|acceptance-link/.test(src), 'não grava em lugar nenhum');
  const pm = fs.readFileSync(path.join(SRC, 'painel-mensagens.js'), 'utf8');
  assert.match(pm, /url === '\/wa\/fitily\/assinaturas'[\s\S]*?auditoria\.registrar/);
});
