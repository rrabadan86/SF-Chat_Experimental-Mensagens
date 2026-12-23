// COB-01 / SOF-06: a fila de cobrança sobrevive ao reinício da SoFIA e o robô enxerga quem ainda vai receber.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

const item = (id, extra = {}) => ({ idCliente: id, telefone: `556299999000${id}`, texto: 'oi', nome: `Aluna ${id}`, tipo: 'saldo', em: new Date().toISOString(), ...extra });
const ler = (arq) => { try { return fs.readFileSync(arq, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

test('COB-01 SOF-06 fila de cobrança: reinício no meio devolve só o que faltava; rodar a cobrança de novo nessa hora não duplica', () => {
  const amb = ambienteIsolado();
  try {
    const fila = amb.req('fila-cobranca'), arq = path.join(amb.data, 'cobranca-outbox.jsonl');
    fs.writeFileSync(arq, [item(1), item(2), { ...item(3), idCliente: undefined, tipo: 'app' }].map((x) => JSON.stringify(x)).join('\n') + '\n');
    const p = fila.pegar(arq); // a SoFIA pegou a fila e mandou a primeira
    assert.strictEqual(p.linhas.length, 3);
    p.concluir(p.linhas[0]);
    assert.strictEqual(fs.existsSync(arq), false);
    // o robô roda a cobrança de novo enquanto ela ainda está mandando: a 2 não entra outra vez, a 4 entra
    const lista = [2, 4].map((i) => ({ idCliente: i, nome: `Aluna ${i}`, celular: `556299999000${i}`, tipo: 'saldo', vencimento: '2026-12-01', vencimentoFmt: '01/12/2026', diasAtraso: 9, valor: 100, link: '' }));
    const r = amb.req('inadimplentes').enfileirar(lista);
    assert.deepStrictEqual([r.enfileirados, r.skipped], [1, 1]);
    assert.deepStrictEqual(ler(arq).map((x) => x.idCliente), [4]);
    // a SoFIA reinicia: voltam a 2 e o aviso do app (que ninguém repõe); a 1, já enviada, não
    assert.strictEqual(fila.recuperar(arq), 2);
    assert.deepStrictEqual(ler(arq).map((x) => x.idCliente || x.tipo), [4, 2, 'app']);
    assert.strictEqual(fila.recuperar(arq), 0, 'não volta duas vezes');
    const q = fila.pegar(arq); for (const l of q.linhas) q.concluir(l);
    assert.deepStrictEqual(fs.readdirSync(amb.data).filter((f) => /cobranca-outbox/.test(f)), [], 'terminou: não sobra arquivo');
  } finally { amb.limpar(); }
});

test('COB-01 a SoFIA conclui cada cobrança na hora do envio, recupera ao subir e não tenta de novo a que saiu', () => {
  const ts = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const f = ts.slice(ts.indexOf('async function processarCobranca('), ts.indexOf('for (const f of filasDeCobranca()) processarCobranca(f)'));
  assert.ok(f.indexOf('filaCobranca.recuperar(') < f.indexOf('filaCobranca.pegar('));
  assert.match(f, /await enviar\(alvo, texto\);\n\s+saiu = true; concluir\(linha\);/);
  assert.match(f, /if \(saiu\) return;[\s\S]{0,200}tentativas \+ 1 </);
  assert.strictEqual((f.match(/continue;/g) || []).length, (f.match(/concluir\(linha\); continue;/g) || []).length, 'item descartado também sai do arquivo');
});
