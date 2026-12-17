// SOF-01: quando a recepção assume a conversa, a SoFIA pausa naquela conversa. O painel
// grava quem assumiu em sofia-humano.json (a SoFIA lê o mesmo arquivo a cada mensagem).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

test('SOF-01 recepção assume: o painel grava quem assumiu (gravação atômica, nunca o arquivo pela metade) e devolve ao soltar', () => {
  const amb = ambienteIsolado();
  try {
    const ed = amb.req('sofia-editor');
    const arq = path.join(amb.sofia, 'sofia-humano.json');
    ed.setControleHumano('5561911110001', true, 'Ana');
    ed.setControleHumano('5561911110002', true, 'Bia');
    let o = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.deepStrictEqual(Object.keys(o).sort(), ['5561911110001', '5561911110002']);
    assert.strictEqual(o['5561911110001'].por, 'Ana');
    ed.setControleHumano('5561911110001', false, 'Ana');
    o = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.deepStrictEqual(Object.keys(o), ['5561911110002'], 'devolveu só a que soltou');
    assert.deepStrictEqual(fs.readdirSync(amb.sofia).filter(f => /humano\.json\.tmp/.test(f)), [], 'sem temporário sobrando');
    const src = fs.readFileSync(path.join(amb.exp, 'src', 'sofia-editor.js'), 'utf8');
    assert.match(src, /gravarArquivo\(F\.humano, JSON\.stringify\(o\)\)/, 'troca o arquivo de uma vez (a SoFIA nunca lê pela metade)');
  } finally { amb.limpar(); }
});
