// PAI-14: Slim Club desligado numa unidade (SLIMCLUB_DESLIGADO=1 no Experimental/.env).
// Pedido do dono, 10/12/2026: Guará, Lago Norte e Sorocaba sem Slim Club.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ambienteIsolado, portaLivre } = require('../ajuda');

const pedir = (porta, metodo, url, cookie, corpo = '') => new Promise((ok) => {
  const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 15000,
    headers: { cookie: cookie || '', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corpo), accept: 'text/html' } },
  (r) => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => ok({ st: r.statusCode, cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});

test('PAI-14 Slim Club desligado na unidade: some a aba e as páginas públicas e do painel respondem "indisponível"', { timeout: 120000 }, async () => {
  const { desligado } = require(path.resolve(__dirname, '..', '..', 'src', 'slimclub.js'));
  assert.strictEqual(desligado({ SLIMCLUB_DESLIGADO: '1' }), true);
  assert.strictEqual(desligado({ SLIMCLUB_DESLIGADO: 'sim' }), true);
  assert.strictEqual(desligado({ SLIMCLUB_DESLIGADO: '0' }), false);
  assert.strictEqual(desligado({}), false, 'sem a linha no .env continua ligado');

  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=exemplo-do-dono-123\nSOFIA_DIR=${amb.sofia}\nSLIMCLUB_DESLIGADO=1\n`);
    amb.gravarSofia('sofia-prompt.txt', 'prompt de exemplo');
    amb.req('usuarios').criar({ usuario: 'clube', senha: 'exemplo-1234', telas: ['slimclub', 'formularios'], trocarSenha: false });
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR', 'SLIMCLUB_DESLIGADO']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; painel.stdout.on('data', d => { log += d; }); painel.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise(r => setTimeout(r, 300)); }
    const entrar = async (u, s) => String(((await pedir(porta, 'POST', '/login', '', `usuario=${u}&senha=${s}`)).cookie || [])[0] || '').split(';')[0];

    const falhas = [];
    for (const u of ['/slimclub', '/SlimClubCadastro', '/slimclub/entrar']) {
      const r = await pedir(porta, 'GET', u);
      if (r.st !== 404 || !/não está disponível nesta unidade/.test(r.corpo || '')) falhas.push(`público ${u}: deu ${r.st}`);
    }
    const adm = await entrar('dono', 'exemplo-do-dono-123');
    const inicio = await pedir(porta, 'GET', '/funil', adm);
    if (inicio.st !== 200) falhas.push(`admin: /funil deu ${inicio.st}`);
    if (/class="nav-slimclub/.test(inicio.corpo || '')) falhas.push('admin: a aba Slim Club ainda aparece');
    const cl = await pedir(porta, 'GET', '/clube', adm);
    if (cl.st !== 404) falhas.push(`admin: /clube deveria responder 404 (deu ${cl.st})`);
    // perfil só com Slim Club + Formulário: não cai na tela desligada ao entrar
    const ck = await entrar('clube', 'exemplo-1234');
    const f = await pedir(porta, 'GET', '/formularios', ck);
    if (f.st !== 200 || /class="nav-slimclub/.test(f.corpo || '')) falhas.push(`perfil clube: /formularios deu ${f.st} ou mostra a aba`);
    assert.deepStrictEqual(falhas, [], falhas.join('\n') + '\n' + log.slice(-800));
  } finally { if (painel) painel.kill(); amb.limpar(); }
});
