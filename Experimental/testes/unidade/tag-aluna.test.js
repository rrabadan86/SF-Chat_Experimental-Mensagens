// TAG-03: a tag "0. Aluna" tira quem é só de Circuito (VIP fica) e a conferência
// (Indicadores → Alunas ativas) mostra quem está na tag e não no relatório, e vice-versa.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', 'src');
const { soCircuito } = require(path.join(SRC, 'auto-tag-alunas'));
const { conferir } = require(path.join(SRC, 'conferencia-tag-aluna'));

test('TAG-03 tag 0. Aluna: tira quem é só de Circuito (pela leitura das ativas ou pelo nome do contrato); VIP e quem tem contrato do método ficam', () => {
  const ativas = { ultimo: { dia: '2026-11-30', ids: ['1', '2'] }, ignorados: { ids: { 3: ['ignorado', 'CIRCUITO SLIM MENSAL'], 4: ['ignorado', 'VIP 2X'], 5: ['fila', 'SLIMFIT 3X'] } } };
  assert.strictEqual(soCircuito('1', 'CIRCUITO SLIM', ativas), false, 'conta no relatório (tem SlimFit vigente): fica, mesmo com Circuito no contrato mostrado');
  assert.strictEqual(soCircuito('3', '', ativas), true, 'o único contrato vigente é de Circuito: sai');
  assert.strictEqual(soCircuito('4', 'VIP 2X', ativas), false, 'VIP fica com a tag');
  assert.strictEqual(soCircuito('5', 'SLIMFIT 3X', ativas), false);
  // sem a leitura das ativas: vale o nome do contrato (em qualquer parte)
  assert.strictEqual(soCircuito('9', 'Circuito Slim', {}), true);
  assert.strictEqual(soCircuito('9', 'SLIMFIT + CIRCUITO', {}), true);
  assert.strictEqual(soCircuito('9', 'SLIMFIT 2X', {}), false);
  assert.strictEqual(soCircuito('9', '', {}), false, 'contrato desconhecido: nunca tira por falta de dado');
});

test('TAG-03 conferência tag × relatório: VIP, contato repetido (mesmo número ou mesma aluna), saiu, sem contrato e quem está no relatório sem a tag', () => {
  const hist = {
    ultimo: { dia: '2026-11-30', ids: ['10', '11', '12', '13'] },
    pessoas: {
      10: { n: 'Ana Souza', nc: 1, iv: [['2026-01-01', '2026-12-31']] },
      11: { n: 'Bia Lima', nc: 1, iv: [['2026-01-01', '2026-12-31']] },
      12: { n: 'Carla Dias', nc: 1, iv: [['2026-01-01', '2026-12-31']] },
      13: { n: 'Duda Reis', nc: 1, iv: [['2026-01-01', '2026-12-31']] },
      20: { n: 'Eva Melo', nc: 1, iv: [['2026-01-01', '2026-11-20']] },
    },
    ignorados: { ids: { 30: ['ignorado', 'VIP MENSAL'], 31: ['sem', ''] } },
  };
  const T = ['0. Aluna'];
  const mapa = {
    '5562999990010': { nome: 'Ana Souza', tags: T, idEvo: '10' },
    '556299990010': { nome: 'Ana S.', tags: T },                       // mesmo número sem o 9
    '5562988880011': { nome: 'Bia Lima', tags: T, idEvo: '11' },
    '5562977770011': { nome: 'Bia (trabalho)', tags: T, idEvo: '11' },  // a mesma aluna, outro número
    '5562966660012': { nome: 'Carla Dias', tags: T },                    // casa pelo nome completo
    '5562955550030': { nome: 'Vera VIP', tags: T, idEvo: '30' },
    '5562944440031': { nome: 'Sem Contrato', tags: T, idEvo: '31' },
    '5562933330020': { nome: 'Eva Melo', tags: T, idEvo: '20' },
    '5562922220013': { nome: 'Duda Reis', tags: ['Lead'], idEvo: '13' }, // no relatório, sem a tag
  };
  const r = conferir({ hist, mapa, tagAluna: '0. Aluna' });
  assert.strictEqual(r.relatorio, 4);
  assert.strictEqual(r.tag, 8);
  const m = Object.fromEntries(r.soTag.map((x) => [x.nome, x.motivo]));
  assert.match(m['Ana S.'], /contato repetido — o mesmo número/);
  assert.match(m['Bia (trabalho)'], /contato repetido — a mesma aluna/);
  assert.match(m['Vera VIP'], /VIP/);
  assert.match(m['Sem Contrato'], /sem contrato vigente/);
  assert.match(m['Eva Melo'], /saiu do relatório \(contrato até 20\/11\)/);
  assert.ok(!('Carla Dias' in m), 'casou pelo nome completo');
  assert.deepStrictEqual(r.soRelatorio.map((x) => x.nome), ['Duda Reis']);
  assert.match(r.soRelatorio[0].motivo, /existe no CRM .* mas sem a tag/);
  // tudo batendo
  const ok = conferir({ hist: { ultimo: { ids: ['10'] }, pessoas: { 10: { n: 'Ana Souza', nc: 1 } } }, mapa: { 1: { nome: 'Ana Souza', tags: T, idEvo: '10' } } });
  assert.deepStrictEqual([ok.soTag.length, ok.soRelatorio.length], [0, 0]);
  assert.strictEqual(conferir({ hist: {}, mapa }).pronta, false, 'sem leitura das ativas: não mostra');
});

test('TAG-04 loja nova: o instalador liga as Alunas/Ex-alunas automáticas (0. Aluna / 0. Ex Aluna) sem mexer em loja que já tem a configuração', () => {
  const fs = require('fs');
  const sh = fs.readFileSync(path.resolve(__dirname, '..', '..', 'setup-novo-studio.sh'), 'utf8');
  const m = /if \[ ! -e "\$EXP_DIR\/data\/auto-tag-alunas\.json" \]; then[\s\S]*?printf '%s' '([^']+)' > "\$EXP_DIR\/data\/auto-tag-alunas\.json"/.exec(sh);
  assert.ok(m, 'o instalador cria data/auto-tag-alunas.json só se ainda não existe');
  const { ambienteIsolado } = require('../ajuda');
  const amb = ambienteIsolado();
  try {
    amb.gravarData('auto-tag-alunas.json', m[1]);
    assert.deepStrictEqual(amb.req('auto-tag-alunas').ler(), { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
  } finally { amb.limpar(); }
});

test('TAG-05 comprou contrato que ainda vai começar: recebe "0. Aluna" no dia da compra (já pagou); foto velha não soma ninguém', () => {
  const fs = require('fs');
  const { ambienteIsolado } = require('../ajuda');
  const amb = ambienteIsolado();
  try {
    const hoje = '2026-12-22';
    const foto = { ultimo: { dia: hoje, ids: ['1'] }, compradas: { 709: ['SLIMFIT 2X', '2027-01-05'] },
      pessoas: { 1: { n: 'Bia Ativa', tel: '5562999990001' }, 709: { n: 'Ana Cláudia Gonçalves', tel: '5562982942222' } } };
    const at = amb.req('auto-tag-alunas');
    assert.deepStrictEqual(at.compradasDaFoto({ foto, hoje }), [{ id: '709', nome: 'Ana Cláudia Gonçalves', telefone: '5562982942222', comprada: ['SLIMFIT 2X', '2027-01-05'] }]);
    assert.deepStrictEqual(at.compradasDaFoto({ foto: { ...foto, ultimo: { dia: '2026-12-10', ids: [] } }, hoje }), [], 'foto antiga: não diz quem comprou agora');
    // a sincronização dá a tag a quem comprou (o contato está sem o 9, como no print)
    amb.gravarData('auto-tag-alunas.json', { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
    const contatos = amb.req('contatos');
    contatos.adicionarTag('556282942222', 'Ana Cláudia Gonçalves', 'FX - 5. Fez Aula Experimental');
    contatos.adicionarTag('5562999990001', 'Bia Ativa', '0. Aluna');
    const r = at.sincronizarTags([{ id: '1', nome: 'Bia Ativa', telefone: '5562999990001' }].concat(at.compradasDaFoto({ foto, hoje })));
    assert.ok(!r.erro && !r.abortado, JSON.stringify(r));
    assert.ok(contatos.acharPorTel('556282942222').contato.tags.includes('0. Aluna'), 'comprou para janeiro: já é aluna');
    // a leitura das 14h relê a foto antes de etiquetar e soma quem comprou (só nas etiquetas, não na planilha)
    const src = fs.readFileSync(path.join(SRC, 'planilha-aniversarios.js'), 'utf8');
    assert.match(src, /await atualizarFotoAtivas\(\); \/\/ TAG-05[^\n]*\n\s*try \{ at = require\('\.\/auto-tag-alunas'\)\.sincronizarTags\(comCompradas\(alunas\), \{ dry: false \}\);/);
    assert.match(src, /'run_ativas_foto\.py'\), '--nomes', '40', '--tempo', '120'\]/);
    assert.match(src, /sincronizarTags\(comCompradas\(alunas\), \{ dry: true \}\)/);
  } finally { amb.limpar(); }
});

test('TAG-05 conferência: quem comprou para começar depois aparece com o motivo (tem a tag, o relatório ainda não conta)', () => {
  const hist = { ultimo: { dia: '2026-12-22', ids: [] }, compradas: { 709: ['SLIMFIT 2X', '2027-01-05'] }, pessoas: {} };
  const r = conferir({ hist, mapa: { 556282942222: { nome: 'Ana', tags: ['0. Aluna'], idEvo: '709' } }, tagAluna: '0. Aluna' });
  assert.match(r.soTag[0].motivo, /comprou o contrato SLIMFIT 2X que começa em 05\/01 — já tem a tag \(TAG-05\)/);
});
