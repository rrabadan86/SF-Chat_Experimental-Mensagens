// PAI-16: o Log de envios mostra cada envio automático que rodou no dia — quantas mensagens
// saíram ou por que nenhuma ("nada a enviar"), pedido do dono em 14/12/2026.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', 'src');
const jr = require(path.join(SRC, 'jobs-resultado.js'));

test('PAI-16 envios que rodaram: anota quantas saíram ou o motivo de nenhuma, sem dado pessoal', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  const arq = path.join(tmp, 'jobs-resultados.json');
  try {
    let n = 0;
    const atividade = { enviosOk: () => n };
    const a = jr.iniciar('Ausentes 10 dias', { atividade, arq });
    console.log('[14/12/2026, 06:10:02] 📭 Nenhuma aluna ativa ausente no período. Nada a enviar.');
    a.fim();
    const b = jr.iniciar('Aniversariantes', { atividade, arq });
    console.log('Enviando para Fulana…'); n += 3;
    b.fim();
    const c = jr.iniciar('Resumo do dia', { atividade, arq });
    c.fim(new Error('grupo não encontrado'));
    c.fim(); // fim repetido não conta de novo
    const dia = require(path.join(SRC, 'relogio.js')).hojeSP();
    const lista = jr.doDia(dia, arq);
    const de = (k) => lista.find(x => x.nome === jr.nomeAmigavel(k));
    assert.strictEqual(de('Ausentes 10 dias').enviados, 0);
    assert.strictEqual(de('Ausentes 10 dias').ultimo.motivo, '📭 Nenhuma aluna ativa ausente no período. Nada a enviar.');
    assert.strictEqual(de('Aniversariantes').enviados, 3);
    assert.strictEqual(de('Aniversariantes').ultimo.motivo, '', 'quem enviou não tem motivo de "nada a enviar"');
    assert.match(de('Resumo do dia').ultimo.erro, /grupo não encontrado/);
    assert.strictEqual(de('Resumo do dia').vezes, 1);
    assert.ok(typeof console.log === 'function' && !/espiao/.test(console.log.name), 'o console volta ao normal');
    const txt = fs.readFileSync(arq, 'utf8');
    assert.ok(!/Fulana/.test(txt), 'só o motivo fica gravado, não o que o job escreveu sobre as pessoas');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('PAI-16 envios que rodaram: o scheduler acompanha todo job e o Log mostra a lista', () => {
  const sch = fs.readFileSync(path.join(SRC, 'scheduler.js'), 'utf8');
  assert.match(sch, /async function comRetry\(nome, fn, opts = \{\}\) \{\s*const acomp = acompanhar\(nome\);/);
  assert.match(sch, /else \{ const acomp = acompanhar\(jobName\);/);
  const pw = fs.readFileSync(path.join(SRC, 'painel-whatsapp.js'), 'utf8');
  assert.match(pw, /require\('\.\/jobs-resultado'\)\.doDia\(d\)/);
  assert.match(pw, /nada a enviar/);
});
