// ALU-01 / ENV-08 / ENV-02: o aviso de renovação (loja no EVO) não vai para quem já
// renovou (contrato na fila) nem para trancada; sem a foto das ativas, não envia.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { ambienteIsolado } = require('../ajuda');

async function comAmb(fn) { const amb = ambienteIsolado(); try { return await fn(amb); } finally { try { fs.rmSync(amb.raiz, { recursive: true, force: true }); } catch (_) {} } }

const FOTO = {
  ultimo: { dia: '2026-12-15', ids: ['4669', '100', '200'] },
  pessoas: {
    4669: { n: 'Aluna Renovou', iv: [['2025-12-01', '2026-12-30']], c: 'FREE 3X', t: false, f: ['FREE 3X SLIMFIT', '2026-12-31'] },
    100: { n: 'Aluna Sem Renovar', iv: [['2025-12-01', '2026-12-30']], c: 'FIXO 2X', t: false },
    200: { n: 'Aluna Trancada', iv: [['2025-12-01', '2026-12-30']], c: 'FIXO 3X', t: true },
    300: { n: 'Saiu Com Futuro', iv: [['2025-01-01', '2026-12-30']], fq: ['FIXO 2X', '2027-01-05'] },
  },
};
const VENCEM = [
  { id: 4669, nome: 'Aluna Renovou', vencimento: '30/12/2026' },
  { id: 100, nome: 'Aluna Sem Renovar', vencimento: '30/12/2026' },
  { id: 200, nome: 'Aluna Trancada', vencimento: '30/12/2026' },
  { id: 300, nome: 'Saiu Com Futuro', vencimento: '30/12/2026' },
  { id: 999, nome: 'Fora Da Foto', vencimento: '30/12/2026' },
];

test('ALU-01 renovação: quem já tem contrato na fila não recebe o aviso; ENV-08 trancada também não', () => comAmb(async (amb) => {
  const { separarRenovadas } = amb.req('renovacao-fila');
  const r = separarRenovadas(VENCEM, { foto: FOTO, hoje: '2026-12-15' });
  assert.deepStrictEqual(r.avisar.map((c) => c.id), [100, 999], 'só quem não renovou (e quem a foto não conhece) recebe');
  const por = Object.fromEntries(r.renovadas.map((c) => [c.id, c.motivo]));
  assert.match(por[4669], /já renovou \(contrato na fila: FREE 3X SLIMFIT\)/);
  assert.match(por[300], /já renovou/);
  assert.match(por[200], /trancada/);
  assert.strictEqual(r.fotoDia, '2026-12-15');
}));

test('ALU-01 ENV-02 renovação: sem a foto das ativas de hoje ou de ontem, não envia nada e avisa', () => comAmb(async (amb) => {
  const { separarRenovadas } = amb.req('renovacao-fila');
  assert.strictEqual(separarRenovadas(VENCEM, { foto: { ...FOTO, ultimo: { dia: '2026-12-14' } }, hoje: '2026-12-15' }).avisar.length, 2, 'foto de ontem ainda vale');
  assert.throws(() => separarRenovadas(VENCEM, { foto: { ...FOTO, ultimo: { dia: '2026-12-13' } }, hoje: '2026-12-15' }), /é de 13\/12\/2026.*Não enviei nada/);
  assert.throws(() => separarRenovadas(VENCEM, { foto: {}, hoje: '2026-12-15' }), /não existe/);
  // sem foto passada, lê data/alunas-ativas-historico.json (da cópia temporária)
  amb.gravarData('alunas-ativas-historico.json', FOTO);
  assert.deepStrictEqual(separarRenovadas(VENCEM, { hoje: '2026-12-15' }).avisar.map((c) => c.id), [100, 999]);
}));

test('ALU-01 renovação: o job do EVO usa o filtro da fila antes de enviar (loja no Fitily já pula quem renovou)', () => {
  const src = fs.readFileSync(require('path').resolve(__dirname, '..', '..', 'src', 'renovar-contratos.js'), 'utf8');
  const iFiltro = src.indexOf("require('./renovacao-fila').separarRenovadas(clientes)");
  assert.ok(iFiltro > 0, 'renovar-contratos.js chama separarRenovadas');
  assert.ok(iFiltro < src.indexOf('await enviarWhatsApp(alvoClientes)'), 'o filtro vem antes do envio');
  assert.ok(/alvoClientes = clientesAvisar/.test(src), 'a lista enviada é a já filtrada');
  const fit = fs.readFileSync(require('path').resolve(__dirname, '..', '..', 'src', 'fitily-alunas.js'), 'utf8');
  assert.ok(/if \(renovou\) continue;/.test(fit));
});
