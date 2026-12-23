// PAI-05 / PAI-12: redefinir a senha (ou excluir o usuário) encerra as sessões abertas dele. Sem isto,
// quem tinha invadido a conta continuava dentro, recebia a tela "crie sua senha" e ficava com ela.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ambienteIsolado, portaLivre } = require('../ajuda');

const pedir = (porta, metodo, url, cookie, corpo = '', extra = {}) => new Promise((ok) => {
  const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 8000,
    headers: { cookie: cookie || '', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corpo), ...extra } },
  (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ st: r.statusCode, loc: r.headers.location || '', cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});

test('PAI-05 PAI-12 senha redefinida ou usuário excluído: as sessões abertas dele caem; 10 erros bloqueiam mesmo trocando o IP do cabeçalho', { timeout: 120000 }, async () => {
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=exemplo-do-dono-123\nSOFIA_DIR=${amb.sofia}\n`);
    amb.gravarSofia('sofia-prompt.txt', 'prompt de exemplo');
    const usuarios = amb.req('usuarios');
    for (const u of ['karine', 'bia']) usuarios.criar({ usuario: u, senha: 'exemplo-inicial-1', telas: ['funil'], trocarSenha: false });
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise((r) => setTimeout(r, 300)); }
    const entrar = async (u, s) => { const r = await pedir(porta, 'POST', '/login', '', `usuario=${u}&senha=${s}`); return String((r.cookie || [])[0] || '').split(';')[0]; };
    const dentro = async (ck) => (await pedir(porta, 'GET', '/funil', ck)).loc !== '/login';

    const dono = await entrar('dono', 'exemplo-do-dono-123'), invasor = await entrar('karine', 'exemplo-inicial-1'), bia = await entrar('bia', 'exemplo-inicial-1');
    assert.ok(await dentro(invasor) && await dentro(bia));
    await pedir(porta, 'POST', '/perfis/senha', dono, 'usuario=karine&senha=exemplo-nova-2');
    assert.strictEqual(await dentro(invasor), false, 'a sessão antiga caiu');
    const r = await pedir(porta, 'POST', '/trocar-senha', invasor, 'nova=senha-do-invasor&confirma=senha-do-invasor');
    assert.strictEqual(r.st, 401, 'e não consegue criar a senha no lugar dela');
    assert.ok(await dentro(bia) && await dentro(dono), 'as outras pessoas continuam');

    // a dona entra em dois aparelhos com a senha nova; ao criar a própria senha, só o aparelho dela fica
    const cel = await entrar('karine', 'exemplo-nova-2'), pc = await entrar('karine', 'exemplo-nova-2');
    await pedir(porta, 'POST', '/trocar-senha', cel, 'nova=exemplo-propria-3&confirma=exemplo-propria-3');
    assert.strictEqual(await dentro(cel), true);
    assert.strictEqual(await dentro(pc), false);

    await pedir(porta, 'POST', '/perfis/excluir', dono, 'usuario=bia');
    usuarios.criar({ usuario: 'bia', senha: 'exemplo-inicial-9', telas: ['funil'], trocarSenha: false });
    assert.strictEqual(await dentro(bia), false, 'outra pessoa com o mesmo usuário não herda a sessão da excluída');

    // o endereço de quem erra a senha vem do servidor da frente (o ÚLTIMO da lista), não do que a pessoa escreve
    for (let i = 0; i < 10; i++) await pedir(porta, 'POST', '/login', '', `usuario=ninguem${i}&senha=x`, { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` });
    const b = await pedir(porta, 'POST', '/login', '', 'usuario=outra&senha=x', { 'x-forwarded-for': '10.9.9.9, 203.0.113.7' });
    assert.match(b.loc, /e=limite/);
  } finally { if (painel) painel.kill(); amb.limpar(); }
});
