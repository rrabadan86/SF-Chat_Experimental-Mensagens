// PAI-07: o que vem de fora (nome digitado no formulário, campanha, professora, canal) nunca vira
// código na tela; e pedido vazio nunca deixa a tela esperando para sempre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ambienteIsolado, portaLivre } = require('../ajuda');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const RUIM = 'Ana</script><img src=x onerror=alert(1)>';

const pedir = (porta, metodo, url, cookie, corpo = '', tipo = 'application/x-www-form-urlencoded') => new Promise((ok) => {
  const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 8000,
    headers: { cookie: cookie || '', 'content-type': tipo, 'content-length': Buffer.byteLength(corpo) } },
  (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ st: r.statusCode, cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});

test('PAI-07 no código das telas, dado dentro de <script> passa por jsonScript e confirm() não recebe texto solto', () => {
  const arquivos = fs.readdirSync(SRC).filter((f) => /^painel-.*\.js$/.test(f));
  assert.ok(arquivos.length > 10);
  for (const f of arquivos) {
    fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').forEach((l, i) => {
      const onde = `${f}:${i + 1}`;
      if (/\$\{\s*JSON\.stringify\(/.test(l)) assert.match(l, /u003c/, `${onde}: use jsonScript(...) (dentro de <script>) ou esc(JSON.stringify(...)) (dentro de atributo)`);
      // apóstrofo no dado quebrava o confirm() e o formulário seguia SEM perguntar; o usuário só aceita a-z 0-9 . _ -
      const c = /confirm\('[^)]*\$\{(?!esc\(u\.usuario\)\})/.exec(l);
      assert.ok(!c, `${onde}: confirm() com dado: use confirm(\${esc(JSON.stringify(texto))})`);
    });
  }
  const { jsonScript } = require('../../src/painel-componentes');
  const s = jsonScript([RUIM, 'a\u2028b']);
  assert.ok(!/<\/script/i.test(s));
  assert.deepStrictEqual(new Function(`return ${s}`)(), [RUIM, 'a\u2028b'], 'o dado chega inteiro na tela');
});

test('PAI-07 PAI-09 no painel: nome malicioso não vira código em Contatos, Tags e Conversas; corpo "null" recebe resposta', { timeout: 120000 }, async () => {
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=exemplo-do-dono-123\nSOFIA_DIR=${amb.sofia}\n`);
    amb.gravarSofia('sofia-prompt.txt', 'prompt de exemplo');
    amb.gravarData('contatos.json', { 5562999990001: { tel: '5562999990001', nome: RUIM, tags: [RUIM], origem: RUIM }, vazio: null });
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise((r) => setTimeout(r, 300)); }
    const ck = String(((await pedir(porta, 'POST', '/login', '', 'usuario=dono&senha=exemplo-do-dono-123')).cookie || [])[0] || '').split(';')[0];
    assert.match(ck, /^sf_sess=/);
    let vistos = 0;
    for (const v of ['contatos', 'tags', 'conversas']) {
      const r = await pedir(porta, 'GET', `/sofia?view=${v}`, ck);
      assert.strictEqual(r.st, 200, `${v} abre (mesmo com uma entrada vazia nos contatos)`);
      assert.ok(!r.corpo.includes('<img src=x onerror'), `${v}: o nome saiu como código`);
      if (r.corpo.includes('\\u003c/script')) vistos++;
    }
    assert.ok(vistos >= 2, 'o nome aparece nas telas, protegido');
    const rotas = ['/sofia/agendar', '/sofia/responder', '/sofia/humano', '/sofia/conversas/encerrar', '/sofia/contatos/bloquear', '/sofia/contatos/excluir-lote'];
    const rs = await Promise.all(rotas.map((u) => pedir(porta, 'POST', u, ck, 'null', 'application/json')));
    rs.forEach((r, i) => { assert.ok(r.st, `${rotas[i]} respondeu`); assert.ok(!/Cannot read/.test(r.corpo), `${rotas[i]}: ${r.corpo.slice(0, 120)}`); });
  } finally { if (painel) painel.kill(); amb.limpar(); }
});

test('PAI-07 planilhas exportadas: nome digitado no formulário não vira fórmula no Excel; número e telefone ficam; os Contatos voltam iguais', () => {
  const amb = ambienteIsolado();
  try {
    const { celula, lerCelula } = amb.req('planilha');
    for (const [v, q] of [['=1+1', "'=1+1"], ['@SOMA(A1)', "'@SOMA(A1)"], ['+cmd|x', "'+cmd|x"], ['-gosto de pilates', "'-gosto de pilates"], ['+55 62 99999-0001', '+55 62 99999-0001'], ['-10,50', '-10,50'], ['Ana; "Bia"', '"Ana; ""Bia"""'], [null, '']]) assert.strictEqual(celula(v), q);
    assert.strictEqual(lerCelula("'=1+1"), '=1+1'); assert.strictEqual(lerCelula("D'Ávila"), "D'Ávila");
    const FORMULA = '=HYPERLINK("http://exemplo.com";"clique")';
    const fm = amb.req('formularios');
    const r = fm.salvar({ titulo: 'Lista', campos: [{ tipo: 'texto', rotulo: 'Obs' }] }, null, 'teste');
    fm.responder(r.form, { nome: FORMULA, telefone: '62999990001', valores: { [r.form.campos[0].id]: '=2+2' }, origem: 'constructor' });
    const linha = fm.csv(r.form.id).split('\r\n')[1];
    assert.match(linha, /;"'=HYPERLINK/); assert.match(linha, /;'=2\+2$/);
    fm.registrarAcesso(r.form.id, 'a1b2c3d4e5f60718', 'constructor', '', '');
    assert.strictEqual(Object.aberturas, undefined, 'origem "constructor" não mexe nos nomes internos do JavaScript');
    assert.strictEqual(fm.acessos(r.form.id).porOrigem[0].aberturas, 1);
    // contatos: exportar e importar de novo não muda nada
    const c = amb.req('contatos');
    c.adicionarTag('62999990001', FORMULA, 'Black Friday');
    const csv = c.exportarCSV();
    assert.match(csv, /"'=HYPERLINK/);
    c.importarCSV(csv.replace(/^\ufeff/, ''));
    assert.strictEqual(c.carregar()['5562999990001'].nome, FORMULA);
  } finally { amb.limpar(); }
});
