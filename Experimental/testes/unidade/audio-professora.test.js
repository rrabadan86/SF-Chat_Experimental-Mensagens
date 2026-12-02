// CONF-04: o áudio da professora vai depois do texto da confirmação/follow-up, e a
// professora é a da aula. Bueno, 02/12/2026: a aula era da Luiza, o áudio dela estava
// no painel e não foi — o robô pegava como "professora" a 1ª célula que sobrava na
// linha do EVO (às vezes o status, o contrato ou uma observação).
const test = require('node:test');
const assert = require('node:assert');
const { ambienteIsolado } = require('../ajuda');

test('CONF-04 professora da aula: coluna "Professor" primeiro; senão a 1ª célula que parece nome de pessoa', () => {
  const amb = ambienteIsolado();
  try {
    const { escolherProf } = amb.req('experimentais-hist');
    assert.strictEqual(escolherProf({ profCand: ['Pendente', 'SLIMFIT 12X - ANUAL', 'Luiza Peixoto'], contrato: 'SLIMFIT 12X - ANUAL', status: 'Pendente' }), 'Luiza Peixoto');
    assert.strictEqual(escolherProf({ profCand: ['Luiza Peixoto', 'Beatriz Almirante'] }), 'Luiza Peixoto', 'a da coluna do cabeçalho vem primeiro');
    assert.strictEqual(escolherProf({ profCand: ['Vai trazer a amiga para a aula', 'Taynara Reges'] }), 'Taynara Reges', 'observação não é professora');
    assert.strictEqual(escolherProf({ profCand: ['Confirmado', 'whatsapp 62 99999-0000'] }), '', 'sem nome de pessoa: fica sem professora');
    assert.strictEqual(escolherProf({ professor: 'Beatriz Almirante' }), 'Beatriz Almirante', 'sem candidatas, vale o campo professor');
    assert.strictEqual(escolherProf({}), '');
  } finally { amb.limpar(); }
});

test('CONF-04 áudio: casa pelo 1º nome da professora (sem acento) e só no grupo da mensagem', () => {
  const amb = ambienteIsolado();
  try {
    const fs = require('fs'), path = require('path');
    const dir = path.join(amb.data, 'mensagens-audios', 'confirmacao_amanha');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'luiza.ogg'), 'x');
    const au = amb.req('audios-msg');
    assert.strictEqual(au.grupoDaChave('confirmacao_amanha'), 'confirmacao_amanha');
    assert.ok(au.caminho('confirmacao_amanha', 'Luíza Peixoto'));
    assert.ok(au.caminho('confirmacao_amanha', 'LUIZA'));
    assert.strictEqual(au.caminho('confirmacao_hoje', 'Luiza Peixoto'), null, 'a de hoje tem os áudios dela');
    assert.strictEqual(au.caminho('confirmacao_amanha', 'Pendente'), null);
  } finally { amb.limpar(); }
});
