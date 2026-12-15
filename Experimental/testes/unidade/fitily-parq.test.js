// FIT-10: link do PAR-Q no fim das mensagens, só na loja do Fitily e só para quem está
// pendente; o link é gerado uma vez e reaproveitado; recusa do Fitily vira aviso no resumo.
// FIT-11: aulas que terminaram sem chamada no resumo do dia. Sem rede: o Fitily é de mentira.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

const FITILY = { sistema: 'fitily', origens: { sofia: 'a', formulario: 'b', express: 'c' }, desde: '2026-12-13' };
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, headers: { get: () => null } });

function fitilyFalso({ contato, post } = {}) {
  const pedidos = [];
  const fetchFn = async (url, o = {}) => {
    pedidos.push({ url, metodo: o.method || 'GET' });
    if (/\/contacts\?/.test(url)) return resp(200, contato || { kind: 'none', id: null, name: null, status: null, personStatus: null });
    if (/\/parq-link$/.test(url)) return post ? post(url) : resp(200, { url: 'https://fitily.exemplo/parq/abc', expiresAt: new Date(Date.now() + 7 * 864e5).toISOString() });
    return resp(404, {});
  };
  return { pedidos, fetchFn };
}

test('FIT-10 PAR-Q: só na loja do Fitily, só para quem está pendente, link gerado uma vez e reaproveitado', async () => {
  const amb = ambienteIsolado();
  process.env.FITILY_API_KEY = 'ffk_exemploexemplo1';
  try {
    const pq = amb.req('fitily-parq');
    const f = fitilyFalso();
    assert.strictEqual(await pq.complemento({ pessoaId: 'P1', parq: { status: 'pending', signedAt: null }, opc: { fetchFn: f.fetchFn } }), '', 'loja no EVO: nada');
    assert.strictEqual(f.pedidos.length, 0);
    amb.gravarData('fonte-gestao.json', FITILY);
    assert.strictEqual(await pq.complemento({ pessoaId: 'P1', parq: { status: 'signed', signedAt: '2026-12-01T10:00:00Z' }, opc: { fetchFn: f.fetchFn } }), '', 'já preencheu: sem link');
    assert.strictEqual(f.pedidos.length, 0, 'nem pede link');
    const t1 = await pq.complemento({ pessoaId: 'P1', parq: { status: 'pending', signedAt: null }, nome: 'Ana', opc: { fetchFn: f.fetchFn } });
    assert.match(t1, /^\n\n📋 Falta preencher a sua ficha de saúde \(PAR-Q\)[\s\S]*https:\/\/fitily\.exemplo\/parq\/abc$/);
    const t2 = await pq.complemento({ pessoaId: 'P1', parq: { status: 'pending', signedAt: null }, opc: { fetchFn: f.fetchFn } });
    assert.strictEqual(t2, t1);
    assert.deepStrictEqual(f.pedidos.map(p => p.metodo), ['POST'], 'um POST só: o segundo reaproveita (link novo cancelaria o anterior)');
    assert.match(f.pedidos[0].url, /\/v1\/integrations\/students\/P1\/parq-link$/);
    assert.ok(!fs.readFileSync(path.join(amb.exp, 'data', 'fitily-parq-links.json'), 'utf8').includes('619'), 'sem telefone no arquivo');
    // sem id/situação: procura pelo telefone em /contacts
    const g = fitilyFalso({ contato: { kind: 'lead', id: 'P2', name: 'Bia', parq: { status: 'pending', signedAt: null } } });
    assert.match(await pq.complemento({ telefone: '(61) 99999-0001', opc: { fetchFn: g.fetchFn } }), /parq\/abc/);
    assert.match(g.pedidos[0].url, /\/contacts\?phone=61999990001$/);
    // Fitily antigo (sem o campo parq): mensagem sai sem link
    const h = fitilyFalso({ contato: { kind: 'lead', id: 'P3', name: 'Cris' } });
    assert.strictEqual(await pq.complemento({ telefone: '61999990002', opc: { fetchFn: h.fetchFn } }), '');
    assert.ok(!h.pedidos.some(p => p.metodo === 'POST'));
    // desligado no painel
    amb.req('jobs-ativos').setAtivo('parqLink', false);
    assert.strictEqual(await pq.complemento({ pessoaId: 'P9', parq: { status: 'pending' }, opc: { fetchFn: f.fetchFn } }), '');
  } finally { delete process.env.FITILY_API_KEY; amb.limpar(); }
});

test('FIT-10 PAR-Q: Fitily recusou (sem nascimento) → mensagem sem link e aviso no resumo; erro nunca impede a mensagem', async () => {
  const amb = ambienteIsolado();
  process.env.FITILY_API_KEY = 'ffk_exemploexemplo1';
  try {
    amb.gravarData('fonte-gestao.json', FITILY);
    const pq = amb.req('fitily-parq');
    const f = fitilyFalso({ post: () => resp(409, { error: { code: 'PARQ_BIRTHDATE_REQUIRED', message: 'sem nascimento' } }) });
    assert.strictEqual(await pq.complemento({ pessoaId: 'P1', parq: { status: 'pending' }, nome: 'Ana Souza', opc: { fetchFn: f.fetchFn } }), '');
    assert.deepStrictEqual(pq.pendenciasDoDia(), [{ nome: 'Ana Souza', motivo: 'sem data de nascimento no Fitily' }]);
    const caiu = { fetchFn: async () => { throw new Error('rede caiu'); } };
    assert.strictEqual(await pq.complemento({ pessoaId: 'P2', parq: { status: 'pending' }, opc: caiu }), '', 'erro de rede: sem link, sem exceção');
    assert.strictEqual(pq.motivoDoErro({ codigo: 'PARQ_ALREADY_SIGNED' }), 'já preenchido');
    assert.strictEqual(pq.motivoDoErro({ codigo: 'UNIT_ONBOARDING', status: 409 }), 'loja ainda em implantação no Fitily');
  } finally { delete process.env.FITILY_API_KEY; amb.limpar(); }
});

test('FIT-10 PAR-Q: as três mensagens levam o link e o painel mostra o cartão só na loja do Fitily', () => {
  const amb = ambienteIsolado();
  try {
    const src = (f) => fs.readFileSync(path.join(amb.exp, 'src', f), 'utf8');
    assert.match(src('enviar_confirmacoes.js'), /mensagemDaConfirmacao\(row\) \+ parq/);
    assert.match(src('scheduler.js'), /comParq\(config\.messagesToday\)/);
    assert.match(src('scheduler.js'), /comParq\(config\.messagesTomorrow\)/);
    assert.match(src('boas-vindas.js'), /require\('\.\/fitily-parq'\)\.complemento\(\{ telefone: x\.telefone/);
    assert.match(src('whatsapp-sender.js'), /await messageBuilder\(/);
    assert.match(src('fitily-scraper.js'), /personId: String\(p\.id \|\| ''\),\n\s+parq:/);
    const E = amb.req('painel-estado'); E._navSess = { admin: true, telas: [] };
    const pw = amb.req('painel-whatsapp');
    assert.ok(!/PAR-Q — link da ficha de saúde/.test(pw.paginaMensagens()), 'loja no EVO: sem o cartão');
    amb.gravarData('fonte-gestao.json', FITILY);
    assert.match(pw.paginaMensagens(), /PAR-Q — link da ficha de saúde/);
  } finally { amb.limpar(); }
});

test('FIT-11 resumo do dia: aulas que terminaram sem chamada (só com o campo attendance do Fitily)', () => {
  const amb = ambienteIsolado();
  try {
    const r = amb.req('resumo-dia');
    const aulas = [
      { date: '2026-12-15', startTime: '07:00', endTime: '08:00', classTypeName: 'SlimFit', instructorName: 'Andreza', attendance: { taken: false, takenAt: null } },
      { date: '2026-12-15', startTime: '08:00', endTime: '09:00', classTypeName: 'SlimFit', instructorName: 'Daniela', attendance: { taken: true, takenAt: '2026-12-15T12:00:00Z' } },
      { date: '2026-12-15', startTime: '19:30', endTime: '20:30', classTypeName: 'SlimFit', instructorName: 'Juliana', attendance: { taken: false, takenAt: null } },
      { date: '2026-12-15', startTime: '06:00', endTime: '07:00', classTypeName: 'SlimFit', instructorName: 'Mônica' },
    ];
    assert.deepStrictEqual(r.aulasSemChamada(aulas, '2026-12-15', '19:45'), [{ time: '07:00', aula: 'SlimFit', prof: 'Andreza' }], 'aula ainda em andamento e Fitily sem o campo ficam de fora');
    const base = { reposicoes: [], fizeram: [], faltaram: [], fecharam: [], rescisoes: [], amanha: [], trancadas: [] };
    const msg = r.montarMensagem({ ...base, semChamada: [{ time: '07:00', aula: 'SlimFit', prof: 'Andreza' }], parqSemLink: [{ nome: 'Ana', motivo: 'sem data de nascimento no Fitily' }], nascConfirmar: [{ nome: 'Bia' }] }, '15/12/2026');
    assert.match(msg, /⚠️ \*Aulas sem chamada\*\n• 07:00 — SlimFit — Prof\. Andreza/);
    assert.match(msg, /📋 \*PAR-Q sem link\*.*\n• Ana — sem data de nascimento no Fitily/);
    assert.match(msg, /🎂 \*Nascimento a confirmar\*.*\n• Bia/);
    assert.ok(!/Aulas sem chamada|PAR-Q sem link|Nascimento a confirmar/.test(r.montarMensagem(base, '15/12/2026')), 'sem nada a avisar, os blocos não aparecem');
  } finally { amb.limpar(); }
});
