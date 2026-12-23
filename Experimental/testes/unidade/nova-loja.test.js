// NOV-01 / NOV-02: assistente 🏪 Nova loja — o coordenador (nova-loja.js) e o endereço
// no DuckDNS (nova-loja-duckdns.js). Sem rede: DuckDNS, DNS e o servidor são de mentira.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

const FORM = { host: '203.0.113.10', usuario: 'root', senha: 'exemplo-senha-root', studio: 'Studio SlimFit Marista', slug: 'marista', endereco: 'painel-marista', contaDuck: '1', fitilyChave: 'ffk_exemploexemplo1', painelSenha: 'exemplo-painel-1' };
const TOKEN = '00000000-0000-0000-0000-000000000000'; // token de exemplo (só zeros)

async function comAmb(fn) { const amb = ambienteIsolado(); try { return await fn(amb); } finally { delete process.env.DUCKDNS_TOKEN_1; delete process.env.DUCKDNS_NOME_1; try { fs.rmSync(amb.raiz, { recursive: true, force: true }); } catch (_) {} } }
const esperar = (cond) => new Promise((ok, falha) => { const t0 = Date.now(); (function v() { if (cond()) return ok(); if (Date.now() - t0 > 3000) return falha(new Error('não terminou')); setTimeout(v, 10); })(); });

test('NOV-02 duckdns: tokens só no .env (nunca para a tela), endereço apontado para o IP e conferido', () => comAmb(async (amb) => {
  const duck = amb.req('nova-loja-duckdns');
  const gravados = {};
  const gravar = (k, v) => { gravados[k] = v; return { ok: true }; };
  assert.throws(() => duck.salvarConta(1, { token: 'não-é-token' }, { gravar }), /não parece do DuckDNS/);
  const c = duck.salvarConta(1, { nome: 'Conta "A"\n', token: TOKEN }, { gravar });
  assert.deepStrictEqual(gravados, { DUCKDNS_NOME_1: 'Conta A', DUCKDNS_TOKEN_1: TOKEN }, 'apelido sem aspas/quebra; token no .env');
  assert.ok(!JSON.stringify(c).includes(TOKEN), 'a lista de contas nunca traz o token');
  assert.deepStrictEqual(c[0], { n: 1, nome: 'Conta A', guardado: true });
  duck.salvarConta(1, { nome: 'Conta A', token: '' }, { gravar: (k, v) => { assert.notStrictEqual(k, 'DUCKDNS_TOKEN_1', 'token em branco mantém o guardado'); return { ok: true }; } });
  assert.strictEqual(duck.tokenDa(1), TOKEN);
  assert.strictEqual(duck.subdominioDe('Painel-Marista.duckdns.org'), 'painel-marista');
  assert.strictEqual(duck.subdominioDe('painel.marista.com.br'), '');
  let pedido = '';
  assert.strictEqual(await duck.atualizarIp({ token: TOKEN, subdominio: 'painel-marista', ip: '203.0.113.10', get: async (u) => { pedido = u; return 'OK'; } }), 'OK');
  assert.match(pedido, /^https:\/\/www\.duckdns\.org\/update\?domains=painel-marista&token=[0-9a-f-]+&ip=203\.0\.113\.10$/);
  assert.strictEqual(await duck.atualizarIp({ token: TOKEN, subdominio: 'painel-marista', ip: '203.0.113.10', get: async () => 'KO' }), 'KO');
  await assert.rejects(duck.atualizarIp({ token: TOKEN, subdominio: 'x', ip: 'servidor.com', get: async () => 'OK' }), /pelo IP/);
  let n = 0;
  assert.strictEqual(await duck.esperarDns('painel-marista.duckdns.org', '203.0.113.10', { resolver: async () => (++n < 3 ? ['198.51.100.1'] : ['203.0.113.10']), dormir: async () => {} }), true);
  assert.strictEqual(await duck.esperarDns('x.duckdns.org', '203.0.113.10', { tempoMs: 0, resolver: async () => { throw new Error('NXDOMAIN'); }, dormir: async () => {} }), false);
}));

test('NOV-02 duckdns: até 5 contas; a tela mostra as salvas, uma linha em branco para adicionar e Excluir', () => comAmb(async (amb) => {
  const duck = amb.req('nova-loja-duckdns');
  const chaves = [1, 2, 3, 4, 5, 6].flatMap((n) => [`DUCKDNS_TOKEN_${n}`, `DUCKDNS_NOME_${n}`]);
  const gravados = {};
  const gravar = (k, v) => { gravados[k] = v; return { ok: true }; };
  try {
    chaves.forEach((k) => delete process.env[k]);
    process.env.DUCKDNS_TOKEN_1 = TOKEN; process.env.DUCKDNS_NOME_1 = 'Conta A';
    process.env.DUCKDNS_TOKEN_2 = TOKEN; process.env.DUCKDNS_NOME_2 = 'Conta B';
    assert.deepStrictEqual(duck.visiveis().map((c) => [c.n, c.nova]), [[1, false], [2, false], [3, true]], 'duas salvas + uma em branco');
    duck.salvarConta(3, { nome: '', token: '' }, { gravar });
    assert.deepStrictEqual(gravados, {}, 'linha em branco não cria conta vazia');
    duck.salvarConta(3, { nome: 'Conta C', token: TOKEN }, { gravar });
    assert.deepStrictEqual(gravados, { DUCKDNS_NOME_3: 'Conta C', DUCKDNS_TOKEN_3: TOKEN });
    assert.strictEqual(duck.tokenDa(3), TOKEN, 'a conta 3 já serve para apontar o endereço');
    assert.ok(!JSON.stringify(duck.visiveis()).includes(TOKEN), 'a tela nunca recebe o token');
    for (const n of [4, 5]) duck.salvarConta(n, { nome: 'Conta ' + n, token: TOKEN }, { gravar });
    assert.deepStrictEqual(duck.visiveis().map((c) => c.n), [1, 2, 3, 4, 5], 'com 5 contas não sobra linha em branco');
    assert.throws(() => duck.salvarConta(6, { nome: 'x', token: TOKEN }, { gravar }), /Conta inválida/);
    assert.strictEqual(duck.tokenDa(6), '');
    const html = amb.req('painel-nova-loja').secaoNovaLoja({ demo: true });
    assert.match(html, /name="nome5"/); assert.doesNotMatch(html, /name="nome6"/); assert.ok(!html.includes(TOKEN));
    assert.match(html, /name="excluir" value="5"/, 'cada conta salva tem o botão Excluir');
    // excluir: tira apelido e token do .env e libera a linha
    const arq = path.join(amb.raiz, 'duck.env');
    fs.writeFileSync(arq, `A=1\nDUCKDNS_NOME_4=Conta 4\nDUCKDNS_TOKEN_4=${TOKEN}\nB=2\n`);
    duck.excluirConta(4, { arq });
    assert.strictEqual(fs.readFileSync(arq, 'utf8'), 'A=1\nB=2\n');
    assert.strictEqual(duck.tokenDa(4), '');
    assert.deepStrictEqual(duck.visiveis().map((c) => [c.n, c.nova]), [[1, false], [2, false], [3, false], [5, false], [4, true]], 'a 4 volta a ser a linha em branco');
    assert.throws(() => duck.excluirConta(9, { arq }), /Conta inválida/);
    // apelido comprido (e-mail) não é cortado
    duck.salvarConta(1, { nome: 'conta.de.exemplo.comprida@example.com', token: '' }, { gravar });
    assert.strictEqual(gravados.DUCKDNS_NOME_1, 'conta.de.exemplo.comprida@example.com');
  } finally { chaves.forEach((k) => delete process.env[k]); }
}));

test('NOV-01 nova loja: o formulário vira dados conferidos (chave do Fitily, endereço do DuckDNS) e aponta o campo com erro', () => comAmb(async (amb) => {
  process.env.DUCKDNS_TOKEN_1 = TOKEN;
  const nl = amb.req('nova-loja');
  const r = nl.lerFormulario(FORM);
  assert.deepStrictEqual(r.erros, []);
  assert.strictEqual(r.d.dominio, 'painel-marista.duckdns.org');
  assert.strictEqual(r.d.porta, '');
  assert.strictEqual(r.segredos.FITILY_API_KEY, 'ffk_exemploexemplo1');
  assert.ok(!Object.keys(r.segredos).some((k) => /^EVO_/.test(k)), 'loja nova não leva nada do EVO');
  assert.strictEqual(nl.lerFormulario({ ...FORM, segundaLoja: '1' }).d.porta, '8081');
  assert.strictEqual(nl.lerFormulario({ ...FORM, fitilyChave: 'chave-errada' }).erros[0].campo, 'fitilyChave');
  assert.strictEqual(nl.lerFormulario({ ...FORM, slug: 'Loja Nova' }).erros[0].campo, 'slug');
  assert.strictEqual(nl.lerFormulario({ ...FORM, endereco: 'painel marista' }).erros[0].campo, 'endereco');
  delete process.env.DUCKDNS_TOKEN_1;
  assert.strictEqual(nl.lerFormulario(FORM).erros[0].campo, 'contaDuck', 'conta sem token guardado');
}));

test('NOV-01 nova loja: endereço primeiro, depois o servidor; DuckDNS recusou = não entra no servidor; uma instalação por vez', () => comAmb(async (amb) => {
  process.env.DUCKDNS_TOKEN_1 = TOKEN;
  const nl = amb.req('nova-loja');
  const ordem = [];
  const duckFn = { subdominioDe: (d) => d.replace(/\.duckdns\.org$/, ''), tokenDa: () => TOKEN, atualizarIp: async (o) => { ordem.push('duck:' + o.subdominio + '>' + o.ip); return 'OK'; }, esperarDns: async () => { ordem.push('dns'); return true; } };
  let liberar; const segura = new Promise((r) => { liberar = r; });
  const remotoFn = { lerEstado: () => null, instalar: async (d, o) => { ordem.push('instalar:' + d.slug + ':' + (o.senha ? 'com-senha' : 'sem')); assert.strictEqual(o.segredos.FITILY_API_KEY, 'ffk_exemploexemplo1'); await segura; return { ok: true, etapa: 'rodando' }; } };
  assert.deepStrictEqual(nl.iniciar(FORM, { duckFn, remotoFn }), { ok: true, slug: 'marista' });
  await esperar(() => ordem.length === 3);
  assert.strictEqual(nl.iniciar(FORM, { duckFn, remotoFn }).erro, 'Essa instalação já está em andamento.');
  liberar();
  await esperar(() => nl._emAndamento.get('marista').fim);
  assert.deepStrictEqual(ordem, ['duck:painel-marista>203.0.113.10', 'dns', 'instalar:marista:com-senha']);
  const st = await nl.status('marista', { remotoFn });
  assert.strictEqual(st.fase, 'painel', 'sem estado gravado ainda, mostra o que o painel fez');
  assert.ok(st.painel.linhas.some((l) => /aponta|Apontando/.test(l)));
  // DuckDNS recusou: não entra no servidor
  const ordem2 = [];
  nl.iniciar({ ...FORM, slug: 'outra' }, { duckFn: { ...duckFn, atualizarIp: async () => 'KO' }, remotoFn: { lerEstado: () => null, instalar: async () => { ordem2.push('instalar'); return { ok: true }; } } });
  await esperar(() => nl._emAndamento.get('outra').fim);
  assert.deepStrictEqual(ordem2, []);
  assert.match(nl._emAndamento.get('outra').resultado.erro, /não existe nessa conta/);
  // sem senha só dá para continuar uma instalação que já tem a chave
  assert.strictEqual(nl.iniciar({ ...FORM, slug: 'nova', senha: '' }, { duckFn, remotoFn }).campo, 'senha');
  assert.strictEqual(nl.iniciar({ ...FORM, slug: 'x2', host: '203.0.113.99' }, { duckFn, remotoFn: { lerEstado: () => ({ host: '203.0.113.10', passos: {} }) } }).campo, 'slug', 'apelido já usado em outro servidor');
}));

test('NOV-01 nova loja: andamento — instalando, concluída, parou e sem contato (lê no servidor no máximo a cada 5 s)', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja');
  let est = { slug: 'marista', studio: 'Studio SlimFit Marista', dominio: 'painel-marista.duckdns.org', host: '203.0.113.10', passos: { chave: {}, lancada: {} }, dados: { slug: 'marista' } };
  let leituras = 0, resp = { ok: true, terminou: false, codigo: null, linhas: ['📦 instalando'] };
  const remotoFn = { lerEstado: () => est, acompanhar: async () => { leituras++; return resp; } };
  assert.strictEqual((await nl.status('marista', { remotoFn, agora: 1000 })).fase, 'instalando');
  await nl.status('marista', { remotoFn, agora: 3000 });
  assert.strictEqual(leituras, 1, 'dentro de 5 s usa a leitura guardada');
  resp = { ok: true, terminou: true, codigo: 0, linhas: ['fim'] };
  const fim = await nl.status('marista', { remotoFn, agora: 7000 });
  assert.deepStrictEqual([fim.fase, fim.remoto.linhas], ['concluida', ['fim']]);
  resp = { ok: true, terminou: true, codigo: 1, linhas: ['❌'] };
  const parou = await nl.status('marista', { remotoFn, agora: 13000 });
  assert.strictEqual(parou.fase, 'parou');
  assert.deepStrictEqual(parou.dados, { slug: 'marista' }, 'o andamento traz os dados (sem segredo) para o botão "Continuar daqui"');
  resp = { ok: false, erro: 'Não consegui alcançar o servidor' };
  const sc = await nl.status('marista', { remotoFn, agora: 19000 });
  assert.deepStrictEqual([sc.fase, sc.erro], ['sem-contato', 'Não consegui alcançar o servidor']);
  est = { ...est, passos: {} };
  assert.strictEqual((await nl.status('marista', { remotoFn, agora: 25000 })).fase, 'nao-iniciada');
  assert.strictEqual((await nl.status('nada', { remotoFn: { lerEstado: () => null } })).ok, false);
}));

test('NOV-03 conferência: lê o resultado do servidor em itens ✅/❌ com o que fazer', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja-remoto');
  const seg = { ok: true, segmentos: amb.req('conferir-segmentos').avaliar(['Clientes Ativos', 'Vencimento de contrato semana atual', 'Aniversariantes', 'Com débito pendente']) };
  const itens = nl.lerConferencia(['@@CHECK', '   ✅ EVO_EMAIL ok', '   ❌ ANTHROPIC_API_KEY vazio — a SoFIA não responde.', '@@PM2', 'PM2 marista-painel online', 'PM2 marista-exp online', 'PM2 marista-sofia online', 'PM2 marista-form errored',
    '@@IA', 'IA=vazia', '@@SEG', 'SEGMENTOS_JSON=' + JSON.stringify(seg), '@@AQ', 'AQ=ligado', '@@FIM@@']);
  const por = Object.fromEntries(itens.map((i) => [i.id, i]));
  assert.strictEqual(por.check.ok, false); assert.match(por.check.detalhe, /ANTHROPIC_API_KEY vazio/);
  assert.strictEqual(por.pm2.ok, false); assert.match(por.pm2.detalhe, /marista-form \(errored\)/);
  assert.strictEqual(por.ia.ok, false); assert.match(por.ia.detalhe, /Credenciais/);
  assert.strictEqual(por['seg-vencimento'].ok, true);
  assert.strictEqual(por['seg-aniversariantes'].ok, true);
  assert.strictEqual(por['seg-debito'].ok, false, '"Com débito pendente" não é o nome exato que a cobrança procura');
  assert.match(por['seg-debito'].detalhe, /Com débito: Sim/);
  assert.strictEqual(por.aquecimento.ok, true);
  assert.deepStrictEqual(nl.lerConferencia(['@@SEM_PASTA']).map((i) => i.ok), [false]);
  const semEvo = nl.lerConferencia(['@@SEG', 'SEGMENTOS_JSON={"ok":false,"erro":"Senha do EVO recusada antes — o robô não tenta de novo."}']);
  assert.match(semEvo.find((i) => i.id === 'evo').detalhe, /recusada/);
}));

test('NOV-03 conferência: --check que passa com avisos (🟡/⚠️) conta como rodado e mostra os avisos', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja-remoto');
  const check = (linhas) => nl.lerConferencia(['@@CHECK', ...linhas]).find((i) => i.id === 'check');
  const aviso = check(['   ⚠️  HEADLESS=true — o EVO (Angular) é instável em headless puro.', '🟡 Verificação passou com AVISOS (⚠️). Revise os pontos acima — pode subir se forem esperados:']);
  assert.strictEqual(aviso.ok, true);
  assert.match(aviso.detalhe, /com avisos: HEADLESS=true/);
  assert.doesNotMatch(aviso.detalhe, /Não consegui/);
  const reprovada = check(['   ❌ EVO_TOKEN vazio.', '❌ Verificação REPROVADA. Corrija os ❌ acima e rode --check de novo antes de --start.']);
  assert.strictEqual(reprovada.ok, false);
  assert.strictEqual(reprovada.detalhe, 'EVO_TOKEN vazio.');
  assert.match(nl.scriptConferencia({ slug: 'x', pasta: '/root/x' }), /grep -E "✅\|❌\|🟡\|⚠"/);
}));

test('NOV-03 conferência da loja no Fitily: chave aceita, origens escolhidas pelo nome e nada de segmentos do EVO', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja-remoto');
  const ok = nl.lerConferencia(['@@FI', 'FITILY_JSON=' + JSON.stringify({ ok: true, total: 5, escolhidas: ['sofia', 'formulario', 'express'], faltam: [] }), '@@SEG', 'SEG=fitily']);
  const por = Object.fromEntries(ok.map((i) => [i.id, i]));
  assert.strictEqual(por.fitily.ok, true); assert.strictEqual(por.origens.ok, true);
  assert.match(por.origens.detalhe, /SofIA, Formulário, Balcão/);
  assert.ok(!ok.some((i) => i.id === 'evo' || /^seg-/.test(i.id)), 'sem item do EVO');
  const falta = nl.lerConferencia(['@@FI', 'FITILY_JSON=' + JSON.stringify({ ok: true, total: 2, escolhidas: [], faltam: ['express'] }), '@@SEG', 'SEG=fitily']);
  assert.match(falta.find((i) => i.id === 'origens').detalhe, /Cadastro Express — escolha em WhatsApp/);
  const ruim = nl.lerConferencia(['@@FI', 'FITILY_JSON={"ok":false,"erro":"sem-chave"}', '@@SEG', 'SEG=fitily']);
  assert.match(ruim.find((i) => i.id === 'fitily').detalhe, /Sem a chave do Fitily/);
  // origens pelo nome: SofIA, Formulário, Balcão; nunca troca o que já foi escolhido
  const fg = amb.req('fonte-gestao'); const arq = require('path').join(amb.exp, 'data', 'fonte-gestao.json');
  fg.gravar({ sistema: 'fitily', origens: { sofia: '', formulario: '', express: 'escolhida' } }, arq);
  const r = fg.preencherOrigensPadrao([{ id: 'a', label: 'SofIA' }, { id: 'b', label: 'Formulario' }, { id: 'c', label: 'Balcão' }, { id: 'escolhida', label: 'Instagram' }], arq);
  assert.deepStrictEqual(r.origens, { sofia: 'a', formulario: 'b', express: 'escolhida' });
  assert.deepStrictEqual(r.faltam, []);
  const fo = amb.req('fitily-origens-padrao');
  assert.deepStrictEqual(await fo.rodar({ arq, apiFn: { chave: () => '', origens: async () => [] } }), { ok: false, erro: 'sem-chave' });
  fg.gravar({ sistema: 'evo' }, arq);
  assert.deepStrictEqual(await fo.rodar({ arq, apiFn: { chave: () => 'ffk_x', origens: async () => { throw new Error('não deveria ler'); } } }), { ok: true, pulado: true }, 'loja no EVO: não mexe');
}));

test('NOV-03 conferência: o script só lê, não leva segredo na linha de comando e só liga o aquecimento quando pedido', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja-remoto');
  const est = { slug: 'marista', segundaLoja: false };
  const sc = nl.scriptConferencia(est, { ligarAquecimento: true });
  assert.match(sc, /setup-novo-studio\.sh --slug 'marista' --check --no-git-pull/);
  assert.match(sc, /node src\/conferir-segmentos\.js/);
  assert.match(sc, /node src\/fitily-origens-padrao\.js/);
  assert.match(sc, /ehFitily\(\)\?0:1\)" 2>\/dev\/null; then echo "SEG=fitily"/, 'loja no Fitily não procura segmentos no EVO');
  assert.match(sc, /a\.gravar\(d,7\)/, 'aquecimento de 7 dias');
  assert.doesNotMatch(sc, /x-api-key: \$|curl/, 'a chave da IA é lida pelo node, não vai na linha de comando');
  assert.match(nl.scriptConferencia(est, { ligarAquecimento: false }), /AQ=nao-pedido/);
  assert.match(nl.scriptConferencia({ slug: 'ls2', segundaLoja: true }), /cd '\/root\/slimfit-ls2\/Experimental'/);
  // conferir-segmentos: mesmos nomes que os jobs procuram
  const av = amb.req('conferir-segmentos').avaliar(['VENCIMENTO DE CONTRATO SEMANAL', 'aniversariantes do mês', 'Com  Débito']);
  assert.deepStrictEqual(av.map((x) => x.achado), [true, true, true]);
}));

test('NOV-03 conferência: concluiu → confere sozinha uma vez; o botão não roda duas ao mesmo tempo', () => comAmb(async (amb) => {
  const nl = amb.req('nova-loja');
  let est = { slug: 'marista', dominio: 'painel-marista.duckdns.org', passos: { chave: {}, lancada: {} } };
  let conferencias = 0, solta;
  const remotoFn = { lerEstado: () => est, acompanhar: async () => ({ ok: true, terminou: true, codigo: 0, linhas: [] }), conferir: async () => { conferencias++; await new Promise((r) => { solta = r; }); est = { ...est, conferencia: { em: 1, itens: [{ id: 'https', ok: true }] } }; return { ok: true }; } };
  const s1 = await nl.status('marista', { remotoFn, agora: 1 });
  assert.strictEqual(s1.fase, 'concluida');
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(conferencias, 1, 'começou a conferir sozinha');
  assert.strictEqual(nl.conferir('marista', { remotoFn }).jaRodando, true);
  assert.strictEqual((await nl.status('marista', { remotoFn, agora: 10000 })).conferindo, true);
  solta(); await new Promise((r) => setTimeout(r, 10));
  const s2 = await nl.status('marista', { remotoFn, agora: 20000 });
  assert.deepStrictEqual([s2.conferindo, s2.conferencia.itens[0].id, conferencias], [false, 'https', 1], 'não confere de novo sozinha');
}));

test('NOV-01 nova loja: nasce no Fitily — o script grava a chave, marca a loja como virada e o --check não exige o EVO', () => comAmb(async (amb) => {
  const arq = amb.req('nova-loja-remoto').arquivoSegredos({ FITILY_API_KEY: 'ffk_exemploexemplo1' });
  assert.match(arq, /^FITILY_API_KEY=/m);
  const sh = fs.readFileSync(require('path').resolve(__dirname, '..', '..', 'setup-novo-studio.sh'), 'utf8');
  assert.match(sh, /FITILY_API_KEY\) FITILY_KEY_IN="\$_d"; FITILY=1 ;;/);
  assert.match(sh, /set_env FITILY_API_KEY    "\$FITILY_KEY_IN"   "\$EXP_DIR\/\.env"/);
  assert.match(sh, /if \[ "\$FITILY" = "1" \] && \[ ! -f "\$EXP_DIR\/data\/fonte-gestao\.json" \]; then/, 'marca a loja como Fitily só se ainda não existir');
  assert.match(sh, /"sistema": "fitily"/);
  assert.match(sh, /req FITILY_API_KEY/);
  assert.match(sh, /if \[ "\$fit" = "1" \]; then\n    echo "  · Fitily \(sistema de gestão\):"/, 'no Fitily o --check não pede EVO');
  assert.match(sh, /scripts\/atualizar\.js" --instalar/, 'a loja nova já sai com o comando slimfit-atualizar');
  assert.match(sh, /scripts\/sofia\.js" --instalar/, 'e com o slimfit-sofia');
  assert.match(amb.req('nova-loja-remoto').comandoInstalacao({ slug: 'marista', studio: 'X', dominio: 'p.duckdns.org' }), / --fitily --port '8080'/);
}));

test('NOV-01 nova loja: só no painel do Bueno (NOVA_LOJA liga/desliga; sem ela, segue o Pagamento dos professores)', () => comAmb(async (amb) => {
  const { ativa } = amb.req('nova-loja');
  assert.strictEqual(ativa({}), false, 'loja comum: não aparece');
  assert.strictEqual(ativa({ PAGAMENTO_PROFESSORES: '1' }), true, 'Bueno (tem o pagamento): aparece sem configurar nada');
  assert.strictEqual(ativa({ NOVA_LOJA: '1' }), true);
  assert.strictEqual(ativa({ NOVA_LOJA: '0', PAGAMENTO_PROFESSORES: '1' }), false, 'dá para desligar no Bueno');
  const perfis = fs.readFileSync(require('path').join(amb.exp, 'src', 'painel-perfis.js'), 'utf8');
  assert.match(perfis, /require\('\.\/nova-loja'\)\.ativa\(\) \? item\('novaloja'/, 'a aba só aparece onde está ligada');
  const rotas = fs.readFileSync(require('path').join(amb.exp, 'src', 'painel-mensagens.js'), 'utf8');
  assert.match(rotas, /url\.startsWith\('\/perfis\/novaloja\/'\) && !require\('\.\/nova-loja'\)\.ativa\(\)\) \{ res\.writeHead\(404/, 'e as rotas respondem 404 fora do Bueno');
}));

test('NOV-01 nova loja: na 1ª vez pede o que o script exige (chave do Fitily); IA e grupo podem ficar para depois', () => comAmb(async (amb) => {
  process.env.DUCKDNS_TOKEN_1 = TOKEN;
  const nl = amb.req('nova-loja');
  const remotoFn = { lerEstado: () => null, instalar: async () => ({ ok: true }) };
  const duckFn = { subdominioDe: () => '', tokenDa: () => TOKEN };
  assert.strictEqual(nl.iniciar({ ...FORM, slug: 'semchave', fitilyChave: '' }, { duckFn, remotoFn }).campo, 'fitilyChave', 'chave do Fitily é obrigatória na 1ª vez');
  assert.strictEqual(nl.iniciar({ ...FORM, slug: 'semia', iaChave: '', grupoEquipe: '' }, { duckFn, remotoFn }).ok, true, 'sem IA e sem grupo instala');
  // no "Continuar" (já lançada) não pede de novo: o que já foi gravado vale
  assert.strictEqual(nl.iniciar({ ...FORM, slug: 'cont', fitilyChave: '', senha: '', painelSenha: '' }, { duckFn, remotoFn: { ...remotoFn, lerEstado: () => ({ host: FORM.host, passos: { chave: {}, lancada: {} } }) } }).ok, true);
  const sh = fs.readFileSync(require('path').resolve(__dirname, '..', '..', 'setup-novo-studio.sh'), 'utf8');
  assert.doesNotMatch(sh, /\n\s*req ANTHROPIC_API_KEY/, 'a chave da IA vazia não reprova a instalação');
  assert.match(sh, /ANTHROPIC_API_KEY vazio — a SoFIA só responde depois/);
}));

test('NOV-04 2ª loja com a SoFIA da outra loja: o campo da chave da IA some da tela e, se vier, não vai para o servidor', () => comAmb(async (amb) => {
  process.env.DUCKDNS_TOKEN_1 = TOKEN;
  const nl = amb.req('nova-loja');
  const base = { ...FORM, iaChave: 'valor-de-teste-do-campo' };
  assert.strictEqual(nl.lerFormulario(base).segredos.ANTHROPIC_API_KEY, 'valor-de-teste-do-campo', 'loja comum: a chave da IA vai');
  assert.strictEqual(nl.lerFormulario({ ...base, segundaLoja: '1' }).segredos.ANTHROPIC_API_KEY, 'valor-de-teste-do-campo', '2ª loja com SoFIA própria: vai');
  assert.strictEqual(nl.lerFormulario({ ...base, segundaLoja: '1', sofiaCompartilhada: '1', recepcaoSofia: '5561999990002' }).segredos.ANTHROPIC_API_KEY, '', 'SoFIA da outra loja: não vai');
  const tela = fs.readFileSync(path.join(amb.exp, 'src', 'painel-nova-loja.js'), 'utf8');
  assert.match(tela, /<div id="nlIa">\$\{campo\('iaChave'/, 'o campo fica num bloco que a tela esconde');
  assert.match(tela, /window\.nlIaVer=function\(\)\{[^\n]*b\.style\.display=comp\?'none':'';if\(comp&&f\.elements\.iaChave\)f\.elements\.iaChave\.value='';\};/, 'some e fica vazio com as duas caixas marcadas');
  assert.match(tela, /name="sofiaCompartilhada" value="1" onchange="if\(window\.nlIaVer\)nlIaVer\(\)"/);
}));
