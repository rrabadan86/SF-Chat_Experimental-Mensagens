// WhatsApp → Configuração → Outros envios:
// - 🎁 Presentes por tempo de casa: liga/desliga por loja — vale na hora (o robô confere
//   jobs-ativos no disparo). Com JOBS_OFF=presentes no .env, o cartão nem aparece.
// - ▶ Rodar agora na leitura das alunas ativas: mesmo pedido do "↻ Rodar de novo" do Log.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ambienteIsolado, portaLivre } = require('../ajuda');

const pedir = (porta, metodo, url, cookie, corpo = '') => new Promise((ok) => {
  const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 8000,
    headers: { cookie: cookie || '', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corpo) } },
  (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ st: r.statusCode, loc: r.headers.location || '', cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});

test('Outros envios: Presentes com liga/desliga (desligar grava e o robô pula) e ▶ Rodar agora na leitura das alunas ativas', { timeout: 120000 }, async () => {
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=exemplo-do-dono-123\nSOFIA_DIR=${amb.sofia}\n`);
    amb.gravarSofia('sofia-prompt.txt', 'prompt de exemplo');
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR', 'JOBS_OFF']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise((r) => setTimeout(r, 300)); }
    const ck = String(((await pedir(porta, 'POST', '/login', '', 'usuario=dono&senha=exemplo-do-dono-123')).cookie || [])[0] || '').split(';')[0];
    const pg = (await pedir(porta, 'GET', '/?view=config', ck)).corpo || '';
    assert.match(pg, /id="card-presentes"/, 'o cartão aparece');
    assert.match(pg, /id="envsw_presentesPend"[^>]*>\s*<span[^>]*>Ativado/, 'ligado por padrão');
    const r = await new Promise((ok) => {
      const corpo = JSON.stringify({ chaves: ['presentesPend'], ativo: false });
      const req = http.request({ host: '127.0.0.1', port: porta, path: '/envio/ativo', method: 'POST', headers: { cookie: ck, 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo) } },
        (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok(JSON.parse(b))); });
      req.end(corpo);
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(amb.req('jobs-ativos').ativo('presentesPend'), false, 'o robô lê desligado no disparo');
    // ▶ Rodar agora na "Leitura das alunas ativas": o pedido vai para o robô (data/rodar-job.json)
    assert.match(pg, /data-job="planilha" onclick="cfgRodarJob\(this\)">▶ Rodar agora/, 'botão no cartão da leitura das alunas ativas');
    const rj = await new Promise((ok) => {
      const corpo = JSON.stringify({ job: 'planilha' });
      const req = http.request({ host: '127.0.0.1', port: porta, path: '/hoje/rodar-job', method: 'POST', headers: { cookie: ck, 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo) } },
        (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok(JSON.parse(b))); });
      req.end(corpo);
    });
    assert.ok(rj.ok && rj.id, 'pedido aceito');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(amb.data, 'rodar-job.json'), 'utf8')).job, 'planilha');
  } finally { if (painel) painel.kill(); amb.limpar(); }
});
