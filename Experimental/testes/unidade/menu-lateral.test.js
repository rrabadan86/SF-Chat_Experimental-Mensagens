// PAI-15: menu lateral (PAINEL_MENU_LATERAL=1 no Experimental/.env). Pedido do dono, 10/12/2026
// (revisão de design): as mesmas telas e permissões do menu de abas, em grupos à esquerda.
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
  (r) => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => ok({ st: r.statusCode, loc: r.headers.location || '', cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});
const links = (html) => [...String(html).matchAll(/data-sl="([^"]+)"/g)].map(m => m[1]);

test('PAI-15 menu lateral: mesmas telas e permissões do menu de abas, grupo da tela atual aberto', { timeout: 120000 }, async () => {
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=exemplo-do-dono-123\nSOFIA_DIR=${amb.sofia}\nPAINEL_MENU_LATERAL=1\n`);
    amb.gravarSofia('sofia-prompt.txt', 'prompt de exemplo');
    amb.req('usuarios').criar({ usuario: 'recepcao', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR', 'PAINEL_MENU_LATERAL']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; painel.stdout.on('data', d => { log += d; }); painel.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise(r => setTimeout(r, 300)); }
    const entrar = async (u, s) => String(((await pedir(porta, 'POST', '/login', '', `usuario=${u}&senha=${s}`)).cookie || [])[0] || '').split(';')[0];
    const falhas = [];

    const adm = await entrar('dono', 'exemplo-do-dono-123');
    const conv = await pedir(porta, 'GET', '/sofia?view=conversas', adm);
    if (conv.st !== 200 || !/class="sf-side"/.test(conv.corpo || '')) falhas.push(`admin: /sofia?view=conversas sem o menu lateral (${conv.st})`);
    if (/<nav class="topbar">/.test(conv.corpo || '')) falhas.push('admin: o menu de abas antigo continua na tela');
    // as sub-abas que viraram itens do menu somem já no HTML (sem depender de script)
    if (!/<body class="sf-lateral">/.test(conv.corpo || '')) falhas.push('admin: a página não marca o menu lateral no <body>');
    if (!/<div class="subtabs sl-dup">/.test(conv.corpo || '')) falhas.push('admin: as sub-abas da SoFIA não estão marcadas para sumir');
    // celular estilo app: barra de abas embaixo com a aba da tela atual marcada
    if (!/<nav class="sf-abas" aria-label="Abas">/.test(conv.corpo || '')) falhas.push('admin: falta a barra de abas do celular');
    if (!/<a href="\/sofia\?view=conversas" class="sf-aba on" aria-current="page">/.test(conv.corpo || '')) falhas.push('admin: na SoFIA a aba SoFIA deveria vir marcada');
    if (!/class="cv-filtro-bt"/.test(conv.corpo || '')) falhas.push('admin: Conversas sem o botão de filtros do celular');
    // sair: botão com nome no pé do menu, e o menu do celular usa a altura visível (100dvh), senão o pé fica atrás das barras do navegador
    if (!/<a href="\/logout" class="sl-sair"[^>]*>↪ Sair<\/a>/.test(conv.corpo || '')) falhas.push('admin: falta o botão "Sair" com nome no menu');
    if (!/height:100vh;height:100dvh;overflow-y:auto;overscroll-behavior:contain/.test(conv.corpo || '')) falhas.push('admin: o menu não usa a altura visível do celular (100dvh)');
    // tela média (761 a 1180 px): barra fina de ícones, com o grupo da tela atual marcado e o botão que abre o grupo no menu
    const trilho = (String(conv.corpo).match(/<nav class="sf-trilho"[\s\S]*?<\/nav>/) || [''])[0];
    if (!/<button type="button" class="sf-tr on" aria-current="true" onclick="sfGrupo\('sofia'\)">/.test(trilho)) falhas.push('admin: na barra de ícones a SoFIA deveria vir marcada e abrir o grupo SoFIA');
    for (const g of ['msg', 'ind', 'mais']) if (!trilho.includes(`sfGrupo('${g}')`)) falhas.push(`admin: falta o grupo ${g} na barra de ícones`);
    if (!/href="\/saude"/.test(trilho) || !/href="\/perfis"/.test(trilho)) falhas.push('admin: falta Saúde ou Perfis na barra de ícones');
    if (!/window\.sfGrupo=function\(g\)/.test(conv.corpo) || !/!e\.target\.closest\('\.sf-trilho'\)/.test(conv.corpo)) falhas.push('admin: o botão da barra de ícones não abre o menu (ou o clique fora fecha na hora)');
    const la = links(conv.corpo);
    for (const u of ['/sofia?view=conversas', '/sofia?view=campanhas', '/?view=config', '/hoje', '/funil', '/ativas', '/formularios', '/saude', '/perfis'])
      if (!la.includes(u)) falhas.push(`admin: falta ${u} no menu`);
    if (!/<details class="sl-grp" data-g="sofia" open><summary class="sl-tit">🤖 SoFIA/.test(conv.corpo || '')) falhas.push('admin: na tela da SoFIA o grupo SoFIA deveria vir aberto');
    const funil = await pedir(porta, 'GET', '/funil', adm);
    if (!/<details class="sl-grp" data-g="ind" open><summary class="sl-tit">📊 Indicadores/.test(funil.corpo || '')) falhas.push('admin: no Funil o grupo Indicadores deveria vir aberto');

    // recepção só com Conversas: o menu não mostra o que ela não pode abrir
    const rec = await entrar('recepcao', 'exemplo-1234');
    const rc = await pedir(porta, 'GET', '/sofia?view=conversas', rec);
    const lr = links(rc.corpo);
    if (!lr.includes('/sofia?view=conversas')) falhas.push('recepção: falta Conversas');
    const abasRec = (String(rc.corpo).match(/<nav class="sf-abas"[\s\S]*?<\/nav>/) || [''])[0];
    if (/>WhatsApp</.test(abasRec) || /href="\/\?view=config"/.test(abasRec)) falhas.push('recepção: a barra de abas mostra o WhatsApp, que ela não pode abrir');
    const trilhoRec = (String(rc.corpo).match(/<nav class="sf-trilho"[\s\S]*?<\/nav>/) || [''])[0];
    if (/sfGrupo\('msg'\)|sfGrupo\('mais'\)|href="\/saude"|href="\/perfis"/.test(trilhoRec)) falhas.push('recepção: a barra de ícones mostra um grupo ou tela que ela não pode abrir');
    for (const u of ['/sofia', '/sofia?view=campanhas', '/?view=config', '/perfis', '/saude', '/formularios'])
      if (lr.includes(u)) falhas.push(`recepção: o menu mostra ${u}, que ela não pode abrir`);
    assert.deepStrictEqual(falhas, [], falhas.join('\n') + '\n' + log.slice(-800));
  } finally { if (painel) painel.kill(); amb.limpar(); }
});

test('PAI-15 loja nova já nasce com o menu lateral ligado (instalador)', () => {
  const sh = fs.readFileSync(path.resolve(__dirname, '..', '..', 'setup-novo-studio.sh'), 'utf8');
  const modelo = sh.slice(sh.indexOf('cat > "$EXP_DIR/.env" <<EOF'));
  assert.match(modelo.slice(0, modelo.indexOf('\nEOF\n')), /^PAINEL_MENU_LATERAL=1$/m);
});
