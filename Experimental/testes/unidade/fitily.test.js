// Migração EVO → Fitily, etapa 1 (regras FIT em .claude/rules/evo.md): ligação só de
// leitura, unidade sempre em EVO, limite de pedidos, comparação sem envio, origens.
// Nada aqui fala com o Fitily de verdade: o fetch é falso e os arquivos são temporários.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const api = require(path.join(SRC, 'fitily-api'));
const fonte = require(path.join(SRC, 'fonte-gestao'));
const comp = require(path.join(SRC, 'fitily-comparar'));

const CHAVE_TESTE = 'ffk_exemplo1';
function comChave(fn) {
  return async () => {
    const ant = process.env.FITILY_API_KEY, antUrl = process.env.FITILY_API_URL;
    process.env.FITILY_API_KEY = CHAVE_TESTE; process.env.FITILY_API_URL = 'https://fitily.invalido';
    try { await fn(); } finally {
      if (ant === undefined) delete process.env.FITILY_API_KEY; else process.env.FITILY_API_KEY = ant;
      if (antUrl === undefined) delete process.env.FITILY_API_URL; else process.env.FITILY_API_URL = antUrl;
    }
  };
}
const resposta = (status, corpo, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, headers: { get: (n) => headers[n.toLowerCase()] } });
function pastaTemp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'sf-fitily-')); }

test('FIT-01 a ligação com o Fitily só lê: todo pedido é GET, com a chave no cabeçalho', comChave(async () => {
  const fonteApi = fs.readFileSync(path.join(SRC, 'fitily-api.js'), 'utf8');
  assert.doesNotMatch(fonteApi, /method:\s*'(POST|PUT|PATCH|DELETE)'/, 'fitily-api.js não pode ter pedido que grava nesta etapa');
  const pedidos = [];
  const fetchFn = async (url, o) => { pedidos.push({ url, o }); return resposta(200, { items: [{ id: 'a', label: 'Instagram' }] }); };
  const r = await api.origens({ fetchFn });
  assert.deepStrictEqual(r, [{ id: 'a', label: 'Instagram' }]);
  assert.strictEqual(pedidos.length, 1);
  assert.strictEqual(pedidos[0].o.method, 'GET');
  assert.strictEqual(pedidos[0].o.headers.Authorization, 'Bearer ' + CHAVE_TESTE);
  assert.match(pedidos[0].url, /^https:\/\/fitily\.invalido\/v1\/integrations\/lead-sources$/);
  // Chave: começa com ffk_, sem espaço.
  assert.ok(api.pareceChave(CHAVE_TESTE));
  assert.ok(!api.pareceChave('ffk_ com espaço'));
  assert.ok(!api.pareceChave('sk-ant-outra-coisa'));
  // A tela e o cartão nunca mostram a chave.
  const tela = require(path.join(SRC, 'painel-fitily'));
  const html = tela.pagina() + tela.cardLink();
  assert.ok(html.includes('configurada'));
  assert.ok(!html.includes(CHAVE_TESTE), 'a chave não pode ir para o HTML');
}));

test('FIT-01 sem chave salva, nenhum pedido sai', async () => {
  const ant = process.env.FITILY_API_KEY; delete process.env.FITILY_API_KEY;
  try {
    let chamou = false;
    await assert.rejects(api.origens({ fetchFn: async () => { chamou = true; return resposta(200, {}); } }), /chave do Fitily ainda não foi salva/);
    assert.ok(!chamou);
  } finally { if (ant !== undefined) process.env.FITILY_API_KEY = ant; }
});

test('FIT-02 virada loja por loja: começa no EVO; vira pelo painel só com a chave e as três origens; dá para voltar', () => {
  const dir = pastaTemp();
  try {
    const arq = path.join(dir, 'fonte-gestao.json');
    assert.strictEqual(fonte.VIRADA_LIBERADA, true);
    assert.strictEqual(fonte.sistema(arq), 'evo', 'sem arquivo: EVO');
    // sem chave ou sem as origens: não vira
    assert.match(fonte.virar('fitily', { hoje: '2026-12-13', chaveOk: false }, arq).erro, /chave do Fitily/);
    fs.writeFileSync(arq, JSON.stringify({ sistema: 'evo', origens: { sofia: 'o1', formulario: 'o2' } }));
    assert.match(fonte.virar('fitily', { hoje: '2026-12-13', chaveOk: true }, arq).erro, /Cadastro Express/);
    assert.strictEqual(fonte.sistema(arq), 'evo');
    // com tudo: vira e anota o dia; virar de novo não muda o dia
    fs.writeFileSync(arq, JSON.stringify({ sistema: 'evo', origens: { sofia: 'o1', formulario: 'o2', express: 'o3' }, origensLista: [{ id: 'o1', label: 'A' }] }));
    assert.deepStrictEqual(fonte.virar('fitily', { hoje: '2026-12-13', chaveOk: true }, arq), { ok: true, sistema: 'fitily', desde: '2026-12-13' });
    assert.strictEqual(fonte.sistema(arq), 'fitily');
    assert.strictEqual(fonte.desdeVirada(arq), '2026-12-13');
    fonte.virar('fitily', { hoje: '2026-12-20', chaveOk: true }, arq);
    assert.strictEqual(fonte.ler(arq).desde, '2026-12-13');
    assert.strictEqual(fonte.ler(arq).origensLista.length, 1, 'mantém o resto do arquivo');
    // voltar para o EVO
    assert.strictEqual(fonte.virar('evo', {}, arq).sistema, 'evo');
    assert.strictEqual(fonte.sistema(arq), 'evo');
    assert.strictEqual(fonte.desdeVirada(arq), '');
    // a rota é só de admin e fica na auditoria
    const pm = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'painel-mensagens.js'), 'utf8');
    assert.match(pm, /if \(url === '\/wa\/fitily' \|\| url\.startsWith\('\/wa\/fitily\/'\)\) \{\n    if \(!sess\.admin\) return negarAcesso\(res, sess\);/);
    assert.match(pm, /auditoria\.registrar\(sess\.usuario, 'fitily\.virada'/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// FIT-08: 01/01/2000 é a data padrão de quem migrou sem nascimento — não é aniversário.
test('FIT-08 nascimento padrão 01/01/2000: o robô não manda parabéns nem põe na planilha', async () => {
  const fa = require(path.join(__dirname, '..', '..', 'src', 'fitily-alunas.js'));
  const pessoa = (id, nome, nasc, st) => ({ id, evoId: null, name: nome, phoneE164: '+55619999900' + id, birthDate: nasc, personStatus: st,
    contracts: [{ contractId: 'c' + id, planName: 'SLIMFIT 3X', startDate: '2026-01-01', endDate: '2027-01-01' }], suspensions: [] });
  const todas = [pessoa('01', 'Ana Padrão', '2000-01-01', 'ativa'), pessoa('02', 'Bia Real', '1990-01-01', 'ativa'), pessoa('03', 'Cris Ex', '2000-01-01', 'ex_aluna')];
  assert.deepStrictEqual((await fa.aniversariantesHoje({ todas, hoje: '2027-01-01' })).map(a => a.nome), ['Bia Real']);
  assert.deepStrictEqual(await fa.exAlunasAniversarioHoje({ todas, hoje: '2027-01-01' }), []);
  const plan = await fa.alunasAniversario({ todas, hoje: '2026-12-13', env: {} });
  assert.deepStrictEqual(plan.map(a => [a.nome, a.aniversario]), [['Ana Padrão', ''], ['Bia Real', '01/01']]);
  assert.strictEqual(fa.NASC_PADRAO, '2000-01-01');
});

test('FIT-03 limite: períodos em blocos de 62 dias, todas as páginas, e nova tentativa no 429', comChave(async () => {
  assert.deepStrictEqual(api.blocos('2026-01-01', '2026-03-15'), [['2026-01-01', '2026-03-03'], ['2026-03-04', '2026-03-15']]);
  assert.deepStrictEqual(api.blocos('2026-12-08', '2026-12-08'), [['2026-12-08', '2026-12-08']]);
  // Páginas: segue o nextCursor até o fim.
  const vistos = [];
  const paginas = { '': { items: [{ id: 1 }, { id: 2 }], nextCursor: 'c2' }, c2: { items: [{ id: 3 }], nextCursor: null } };
  const al = await api.alunas('all', { fetchFn: async (url) => { const c = new URL(url).searchParams.get('cursor') || ''; vistos.push(c); return resposta(200, paginas[c]); } });
  assert.deepStrictEqual(al.map(a => a.id), [1, 2, 3]);
  assert.deepStrictEqual(vistos, ['', 'c2']);
  // 429 → espera e tenta de novo.
  let n = 0;
  const t0 = Date.now();
  const r = await api.origens({ fetchFn: async () => (++n === 1 ? resposta(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '1' }) : resposta(200, { items: [] })) });
  assert.deepStrictEqual(r, []);
  assert.strictEqual(n, 2);
  assert.ok(Date.now() - t0 >= 900, 'esperou o Retry-After');
  // 401 não tenta de novo e explica.
  let m = 0;
  await assert.rejects(api.origens({ fetchFn: async () => { m++; return resposta(401, { error: { code: 'UNAUTHENTICATED' } }); } }), /recusou a chave/);
  assert.strictEqual(m, 1);
}));

test('FIT-04 comparação: ativas pelo critério do EVO, casadas pelo número do EVO; experimentais por dia, hora e nome', () => {
  const hoje = '2026-12-08';
  const c = (planName, startDate = '2026-01-01', endDate = '2027-01-01', cancelledAt = null) => ({ planName, startDate, endDate, cancelledAt });
  const alunasFitily = [
    { evoId: 1, name: 'Ana', personStatus: 'ativa', contracts: [c('SLIMFIT 2X FIXA')] },             // nas duas
    { evoId: 2, name: 'Bia', personStatus: 'trancada', contracts: [c('SlimFit Anual')] },             // trancada conta
    { evoId: 3, name: 'Cris', personStatus: 'ativa', contracts: [c('VIP MENSAL 3X')] },               // VIP não conta
    { evoId: 4, name: 'Duda', personStatus: 'ativa', contracts: [c('SLIMFIT', '2026-01-01', '2027-01-01', '2026-11-30')] }, // cancelado
    { evoId: null, name: 'Eva', personStatus: 'ativa', contracts: [c('SLIMFIT 3X')] },                // só no Fitily
    { evoId: 6, name: 'Fê', personStatus: 'ex_aluna', contracts: [c('SLIMFIT', '2025-01-01', '2025-12-01')] },
  ];
  const fotoEvo = { ultimo: { dia: hoje, ids: [1, 2, 3, 6, 7] }, pessoas: { 1: { n: 'Ana Souza' }, 3: { n: 'Cris Lima' }, 6: { n: 'Fê Prado' }, 7: { n: 'Gabi Reis' } } };
  const histEvo = { aulas: {
    a: { dia: '2026-12-05', hora: '07:00', nome: 'Larissa Gomes', status: 'Presença' },
    b: { dia: '2026-12-06', hora: '18:00', nome: 'Bianca Teles', status: 'Falta' },
    c: { dia: '2026-12-08', hora: '09:00', nome: 'Hoje Não Conta', status: '' },
  } };
  const trials = [
    { date: '2026-12-05', startTime: '07:00', status: 'attended', person: { name: 'Larissa G.' } },
    { date: '2026-12-06', startTime: '18:00', status: 'booked', person: { name: 'Bianca Teles' } },
    { date: '2026-12-03', startTime: '19:00', status: 'attended', person: { name: 'Marina Lopes' } },
  ];
  const r = comp.comparar({ alunasFitily, trials, fotoEvo, histEvo, hoje, env: {} });
  assert.strictEqual(r.alunas.evo.total, 5);
  assert.strictEqual(r.alunas.fitily.total, 3); // Ana, Bia, Eva
  assert.strictEqual(r.alunas.emAmbos, 2);       // Ana e Bia
  assert.deepStrictEqual(r.alunas.soEvo.map(p => [p.id, p.fitily]), [['3', 'ativa, sem contrato SlimFit valendo hoje'], ['6', 'ex-aluna'], ['7', 'não está no Fitily']]);
  assert.deepStrictEqual(r.alunas.soFitily.map(p => [p.nome, p.evo]), [['Eva', 'cadastrada só no Fitily']]);
  assert.strictEqual(r.experimentais.evo, 2);
  assert.strictEqual(r.experimentais.fitily, 3);
  assert.strictEqual(r.experimentais.emAmbos, 2);
  assert.deepStrictEqual(r.experimentais.soFitily.map(e => e.nome), ['Marina Lopes']);
  assert.deepStrictEqual(r.experimentais.situacaoDiferente.map(e => [e.nome, e.evo, e.fitily]), [['Bianca Teles', 'faltou', 'agendada']]);
});

test('FIT-04 comparação nunca envia mensagem e, sem chave, não faz nada', async () => {
  const fonteComp = fs.readFileSync(path.join(SRC, 'fitily-comparar.js'), 'utf8');
  assert.doesNotMatch(fonteComp, /require\(['"]\.\/(wa-client|enviar-mensagem|notificar|push)['"]\)/);
  let leu = false;
  const r = await comp.rodar({ apiMod: { chave: () => '', alunas: async () => { leu = true; return []; } } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.semChave);
  assert.ok(!leu);
  // Mensalidades: só os totais do Fitily.
  const cb = comp.resumirCobrancas([{ status: 'overdue', amountCents: 100 }, { status: 'overdue', amountCents: 50 }, { status: 'pending', dueDate: '2026-12-10', amountCents: 70 }, { status: 'paid', amountCents: 30 }], '2026-12-08');
  assert.deepStrictEqual(cb, { vencidas: 2, vencidasCents: 150, aVencer: 1, aVencerCents: 70, pagas: 1, pagasCents: 30 });
});

test('FIT-05 origem das leads: só aceita origem da lista lida do Fitily', () => {
  const dir = pastaTemp();
  try {
    const arq = path.join(dir, 'fonte-gestao.json');
    const r0 = fonte.salvarOrigens({ sofia: 'x1' }, arq);
    assert.strictEqual(r0.ok, false);
    assert.strictEqual(r0.campo, 'fo-sofia');
    fonte.guardarListaOrigens([{ id: 'x1', label: 'Instagram' }, { id: 'x2', label: 'Google' }], arq);
    const r1 = fonte.salvarOrigens({ sofia: 'x1', formulario: 'x2', express: '' }, arq);
    assert.ok(r1.ok);
    assert.deepStrictEqual(fonte.ler(arq).origens, { sofia: 'x1', formulario: 'x2', express: '' });
    assert.strictEqual(fonte.ler(arq).sistema, 'evo');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
