// Migração EVO → Fitily, etapa 2A (regra FIT-07 em .claude/rules/evo.md): o robô lê do
// Fitily nas mesmas formas que lia do EVO, só na loja que virou; o ensaio nunca envia.
// Nada aqui fala com o Fitily de verdade: o fetch é falso e os arquivos são temporários.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const fonte = require(path.join(SRC, 'fonte-gestao'));
const fonteRobo = require(path.join(SRC, 'fonte-robo'));
const { FitilyScraper, linhaExperimental } = require(path.join(SRC, 'fitily-scraper'));
const listas = require(path.join(SRC, 'fitily-alunas'));
const cobranca = require(path.join(SRC, 'fitily-cobranca'));
const ensaio = require(path.join(SRC, 'fitily-ensaio'));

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
const resposta = (corpo) => ({ ok: true, status: 200, json: async () => corpo, headers: { get: () => null } });

const HOJE = '2026-12-09';
const pessoa = (id, evoId, nome, tel) => ({ id, evoId, name: nome, phoneE164: tel });
const ALUNAS = [
  { ...pessoa('F1', 501, 'Ana Lima', '+5561999990001'), personStatus: 'ativa', birthDate: '1990-12-09', lastAttendanceDate: '2026-11-20',
    contracts: [{ contractId: 'c1', planName: 'SLIMFIT 3X', startDate: '2026-06-17', endDate: '2026-12-16' }], suspensions: [] },
  { ...pessoa('F2', null, 'Bia Nova', '+5561999990002'), personStatus: 'ativa', birthDate: '1995-03-01', lastAttendanceDate: '2026-12-08',
    contracts: [{ contractId: 'c2', planName: 'SLIMFIT 2X', startDate: '2026-06-17', endDate: '2026-12-16' },
      { contractId: 'c3', planName: 'SLIMFIT 2X', startDate: '2026-12-17', endDate: '2027-06-16', renewalOf: 'c2' }], suspensions: [] },
  { ...pessoa('F3', 503, 'Carla Tranc', '+5561999990003'), personStatus: 'trancada', birthDate: '1988-12-09', lastAttendanceDate: '2026-10-01',
    contracts: [{ contractId: 'c4', planName: 'SLIMFIT 3X', startDate: '2026-06-17', endDate: '2026-12-16' }],
    suspensions: [{ startDate: '2026-11-01', endDate: '2026-12-31', kind: 'viagem' }] },
  { ...pessoa('F4', 504, 'Duda Ex', '+5561999990004'), personStatus: 'ex_aluna', birthDate: '1992-12-09', contracts: [], suspensions: [] },
];

test('FIT-07 o robô só lê do Fitily na loja que virou: no EVO, a fábrica dá o leitor do EVO', () => {
  const ant = fonte.sistema;
  try {
    fonte.sistema = () => 'evo';
    assert.strictEqual(fonteRobo.ehFitily(), false);
    fonte.sistema = () => 'fitily';
    assert.strictEqual(fonteRobo.ehFitily(), true);
    assert.ok(fonteRobo.novoLeitor() instanceof FitilyScraper);
  } finally { fonte.sistema = ant; }
  // A virada está liberada (13/12/2026), mas cada loja só vira pelo painel (fonte-gestao.json).
  assert.match(fs.readFileSync(path.join(SRC, 'fonte-gestao.js'), 'utf8'), /const VIRADA_LIBERADA = true/);
  // Todo job que lia a lista do EVO tem o desvio para o Fitily.
  for (const f of ['scheduler.js', 'followup-experimental.js', 'follow-up-no-show.js', 'historico-experimentais.js', 'comparecimento.js',
    'resumo-dia.js', 'enviar-circuito.js', 'aniversariantes.js', 'aniversario-ex.js', 'planilha-aniversarios.js', 'renovar-contratos.js',
    'renovacoes-mes-grupo.js', 'ausentes-10-dias.js', 'suspensoes.js', 'inadimplentes.js', 'assinaturas.js', 'free-antecedencia.js', 'boas-vindas.js']) {
    assert.ok(fs.readFileSync(path.join(SRC, f), 'utf8').includes('fonte-robo'), f + ' precisa do desvio para o Fitily');
  }
});

test('FIT-07 experimental do Fitily na forma da linha do EVO (status, telefone, horário)', comChave(async () => {
  const l = linhaExperimental({ bookingId: 'b1', date: HOJE, startTime: '07:00:00', status: 'attended', classTypeName: 'SlimFit',
    instructorName: 'Prof Ju', person: pessoa('p1', null, 'Lu Lead', '+55 61 99999-0009') });
  assert.strictEqual(l.status, 'Presença'); assert.strictEqual(l.phone, '5561999990009'); assert.strictEqual(l.time, '07:00');
  assert.strictEqual(l.date, '09/12/2026'); assert.strictEqual(l.professor, 'Prof Ju');
  const pedidos = [];
  const fetchFn = async (url, o) => { pedidos.push(o.method); return resposta({ items: [
    { bookingId: 'b1', date: HOJE, startTime: '18:00', status: 'booked', person: pessoa('p1', null, 'Lu', '+5561999990009') },
    { bookingId: 'b2', date: HOJE, startTime: '07:00', status: 'cancelled', person: pessoa('p2', null, 'Mi', '+5561999990008') },
  ] }); };
  const s = new FitilyScraper({ fetchFn }); s.hojeIso = () => HOJE;
  const lista = await s.extractClassList();
  assert.deepStrictEqual(lista.map(c => c.status), ['Cancelado', 'Agendado']);
  assert.ok(pedidos.every(m => m === 'GET'));
}));

test('FIT-07 listas de alunas: aniversário pelo nascimento, renovação sem quem já renovou nem trancada, ausente trancada à parte', async () => {
  const o = { hoje: HOJE, todas: ALUNAS, env: {} };
  assert.deepStrictEqual((await listas.aniversariantesHoje(o)).map(a => a.nome), ['Ana Lima', 'Carla Tranc']);
  assert.deepStrictEqual((await listas.exAlunasAniversarioHoje(o)).map(a => a.nome), ['Duda Ex']);
  const ren = await listas.contratosVencendo('2026-12-16', '2026-12-16', o);
  assert.deepStrictEqual(ren.map(r => [r.id, r.vencimento, r.telefone]), [['501', '16/12/2026', '5561999990001']]);
  const au = await listas.ausentes(10, o);
  assert.deepStrictEqual(au.ausentes.map(a => a.nome), ['Ana Lima']);
  assert.deepStrictEqual(au.trancadas.map(a => [a.nome, a.fim]), [['Carla Tranc', '31/12/2026']]);
  const aniv = await listas.alunasAniversario(o);
  assert.deepStrictEqual(aniv.map(a => [a.id, a.aniversario]), [['501', '09/12'], ['F2', '01/03'], ['503', '09/12']]);
});

test('FIT-07 ausentes depois da virada: vale a última presença do Fitily (que trouxe o histórico do EVO); sem presença conta da virada; quase todas ausentes = não envia', async () => {
  const o = { hoje: HOJE, todas: ALUNAS, env: {} };
  // Ana (última presença 20/11, trazida do EVO) está ausente mesmo com a virada há 5 dias
  assert.deepStrictEqual((await listas.ausentes(10, { ...o, desde: '2026-12-04' })).ausentes.map(a => a.nome), ['Ana Lima']);
  assert.deepStrictEqual((await listas.ausentes(10, { ...o, desde: '2026-11-19' })).ausentes.map(a => a.nome), ['Ana Lima']);
  // sem presença nenhuma no Fitily: conta do dia da virada
  const semPres = ALUNAS.map(a => a.id === 'F1' ? { ...a, lastAttendanceDate: null } : a);
  const r = (await listas.ausentes(10, { ...o, todas: semPres, desde: '2026-11-09' })).ausentes;
  assert.deepStrictEqual(r.map(a => [a.nome, a.ultima, a.desdeVirada]), [['Ana Lima', '09/11/2026', true]]);
  assert.deepStrictEqual((await listas.ausentes(10, { ...o, todas: semPres, desde: '2026-12-04' })).ausentes, [], 'virou há 5 dias e sem presença: ainda não');
  // 12 ativas todas sem vir há mais de 10 dias: as presenças não estão sendo lançadas → erro, nada enviado
  const base = ALUNAS.find(a => a.id === 'F1');
  const muitas = Array.from({ length: 12 }, (_, i) => ({ ...base, id: 'M' + i, evoId: null, name: 'Aluna ' + i, phoneE164: '+5561999990' + String(100 + i), lastAttendanceDate: '2026-11-01' }));
  await assert.rejects(listas.ausentes(10, { ...o, todas: muitas, desde: '2026-12-04' }), /presenças não estão sendo lançadas/);
});

test('FIT-07 cobrança: só parcela não paga vencida há X+ dias, soma por pessoa, sem link (saldo devedor)', () => {
  const p = pessoa('P1', 501, 'Ana Lima', '+5561999990001');
  const l = cobranca.inadimplentesDe([
    { person: p, dueDate: '2026-11-05', amountCents: 20000, status: 'overdue' },
    { person: p, dueDate: '2026-12-05', amountCents: 15050, status: 'overdue' },
    { person: p, dueDate: '2026-10-05', amountCents: 20000, status: 'paid', paidAt: '2026-10-05' },
    { person: pessoa('P2', null, 'Bia', '+5561999990002'), dueDate: '2026-12-08', amountCents: 9900, status: 'overdue' },
    { person: pessoa('P3', null, 'Cris', ''), dueDate: '2026-12-20', amountCents: 9900, status: 'pending' },
  ], { diasMin: 2, hoje: HOJE });
  assert.strictEqual(l.length, 1);
  assert.deepStrictEqual(l[0], { idCliente: '501', nome: 'Ana Lima', celular: '5561999990001', tipo: 'saldo', vencimento: '2026-11-05',
    vencimentoFmt: '05/11/2026', diasAtraso: 34, valor: 350.5, link: '' });
});

test('FIT-07 cobrança desligada na loja Fitily: o robô não lê nem enfileira (baixa manual)', async () => {
  assert.strictEqual(cobranca.LIGADA, false);
  const ant = fonte.sistema, antLer = cobranca.lerInadimplentes;
  let leu = false;
  try {
    fonte.sistema = () => 'fitily';
    cobranca.lerInadimplentes = async () => { leu = true; return []; };
    const r = await require(path.join(SRC, 'inadimplentes')).runInadimplentes({ dry: true });
    assert.strictEqual(r.enfileirados, 0); assert.strictEqual(leu, false);
  } finally { fonte.sistema = ant; cobranca.lerInadimplentes = antLer; }
});

test('FIT-07 ensaio nunca envia: só GET no Fitily, não enfileira e grava só o próprio arquivo', comChave(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ensaio-'));
  const metodos = [];
  const fetchFn = async (url, o) => {
    metodos.push(o.method);
    if (/\/students/.test(url)) return resposta({ items: ALUNAS, nextCursor: null });
    if (/\/trials/.test(url)) return resposta({ items: [{ bookingId: 'b1', date: HOJE, startTime: '18:00', status: 'booked', person: pessoa('p1', null, 'Lu Lead', '+5561999990009') }] });
    if (/\/charges/.test(url)) return resposta({ items: [{ person: ALUNAS[0], dueDate: '2026-11-05', amountCents: 20000, status: 'overdue' }] });
    return resposta({ items: [] });
  };
  const arq = path.join(dir, 'fitily-ensaio.json');
  // Foto das ativas no formato do EVO (o ensaio de verdade lê pelo run_ativas_foto.py --fitily).
  const foto = { ultimo: { dia: HOJE, ids: ['501'] }, pessoas: { 501: { n: 'ANA LIMA', tel: '5561999990001',
    iv: [['2026-12-08', '2027-06-07']], cs: [['2026-12-08', '2027-06-07', 'SLIMFIT 3X', '2027-06-07', 0]] } } };
  const r = await ensaio.rodar({ hoje: HOJE, opc: { fetchFn }, env: {}, diasCobranca: 2, arq, foto });
  assert.ok(r.ok, JSON.stringify(r.erros));
  assert.ok(metodos.length > 0 && metodos.every(m => m === 'GET'));
  assert.strictEqual(r.totais.expHoje, 1); assert.strictEqual(r.totais.aniversario, 2); assert.strictEqual(r.totais.aniversarioEx, 1);
  assert.strictEqual(r.totais.boasVindas, 1);
  assert.strictEqual(r.totais.cobranca, 0, 'cobrança desligada na loja Fitily'); assert.ok(r.avisos.some(a => /Cobrança: desligada/.test(a)));
  assert.strictEqual(r.totais.resumoDia, 0); assert.strictEqual(r.totais.circuito, 0);
  assert.strictEqual(r.totais.vencerMes, 0, 'trancada e quem já renovou não entram'); assert.strictEqual(r.totais.anivMes, 0);
  for (const [k] of ensaio.ENVIOS) assert.ok(k in r.totais, 'todo envio tem total: ' + k);
  // Antes da virada o ensaio faz de conta que a loja virou hoje: a última presença do Fitily
  // (com o histórico do EVO) já vale — Ana sem vir desde 20/11 está ausente; os contratos sem
  // assinatura de agora ficam com a recepção (sem criar a base de verdade).
  assert.strictEqual(r.desde, HOJE); assert.strictEqual(r.totais.ausentes, 1); assert.strictEqual(r.totais.assinatura, 0);
  assert.ok(r.avisos.some(a => /virada/.test(a)));
  assert.strictEqual(require(path.join(SRC, 'fitily-assinatura')).lerBase(), null, 'o ensaio não anota a base das assinaturas');
  assert.ok(r.itens.every(i => typeof i.celular === 'boolean' || i.celular === null), 'o ensaio guarda só se tem celular, não o número');
  assert.doesNotMatch(fs.readFileSync(arq, 'utf8'), /5561999990/);
  assert.deepStrictEqual(fs.readdirSync(dir), ['fitily-ensaio.json']);
  const fonteEnsaio = fs.readFileSync(path.join(SRC, 'fitily-ensaio.js'), 'utf8');
  assert.doesNotMatch(fonteEnsaio, /wa-client|enfileirar|sendMessage|registrarDia|outbox/i);
  fs.rmSync(dir, { recursive: true, force: true });
}));

test('FIT-07 assinatura no Fitily: só contrato novo; gera o link uma vez e reaproveita; não mexe no link da recepção', comChave(async () => {
  const { ambienteIsolado, semEsperas } = require('../ajuda');
  const amb = ambienteIsolado(); const volta = semEsperas();
  process.env.NODE_ENV = 'test'; process.env.SF_AGORA = '2026-12-09T10:07:00-03:00';
  try {
    amb.req('fonte-gestao').sistema = () => 'fitily';
    const wa = amb.whatsappFalso();
    const contrato = (id, st) => ({ contractId: id, planName: 'SLIMFIT 3X', startDate: '2026-12-01', endDate: '2027-11-30', acceptance: { status: st } });
    const alunas = [
      { ...pessoa('F1', 501, 'Ana Lima', '+5561999990001'), personStatus: 'ativa', contracts: [contrato('c1', 'not_requested')] },
      { ...pessoa('F2', null, 'Bia Nova', '+5561999990002'), personStatus: 'ativa', contracts: [contrato('c2', 'pending')] },
    ];
    const metodos = [];
    const fetchFn = async (url, o) => {
      metodos.push(o.method + ' ' + url.replace(/^https:\/\/fitily\.invalido\/v1\/integrations/, '').replace(/\?.*/, ''));
      if (o.method === 'POST') return { ok: true, status: 200, json: async () => ({ url: 'https://assinar.exemplo/' + url.split('/').slice(-2, -1)[0], expiresAt: '2026-12-12T00:00:00Z' }) };
      return resposta({ items: alunas, nextCursor: null });
    };
    const as = amb.req('assinaturas');
    // 1ª leitura depois da virada: os contratos que já existiam (vieram do EVO) ficam de fora.
    await as.runAssinaturas({ log: () => {}, opc: { fetchFn } });
    assert.strictEqual(wa.enviados.length, 0);
    assert.ok(!metodos.some(m => m.startsWith('POST')), 'contrato migrado não gera link');
    // Contratos novos: c3 ninguém pediu (o robô gera), c4 a recepção já mandou (não mexe).
    alunas[0].contracts.push(contrato('c3', 'not_requested'));
    alunas[1].contracts.push(contrato('c4', 'pending'));
    await as.runAssinaturas({ log: () => {}, opc: { fetchFn } });
    assert.deepStrictEqual(wa.enviados.map(e => [e.tel, e.chave]), [['5561999990001', 'assinatura_contrato']]);
    assert.match(wa.enviados[0].texto, /https:\/\/assinar\.exemplo\/c3/);
    assert.deepStrictEqual(metodos.filter(m => m.startsWith('POST')), ['POST /contracts/c3/acceptance-link']);
    const bia = as.candidatas().lista.find(x => x.contrato === 'c4');
    assert.match(bia.motivo, /recepção já mandou o link/);
    // Mesmo dia: não repete (ALU-07). Dia seguinte: reaproveita o link (não gera outro, que cancelaria o 1º).
    await as.runAssinaturas({ log: () => {}, opc: { fetchFn } });
    assert.strictEqual(wa.enviados.length, 1);
    process.env.SF_AGORA = '2026-12-10T10:07:00-03:00';
    alunas[0].contracts[1].acceptance.status = 'pending';
    await as.runAssinaturas({ log: () => {}, opc: { fetchFn } });
    assert.strictEqual(wa.enviados.length, 2);
    assert.strictEqual(metodos.filter(m => m.startsWith('POST')).length, 1, 'reaproveitou o link que o robô gerou');
    // Simulação (dry) nunca grava no Fitily.
    process.env.SF_AGORA = '2026-12-11T10:07:00-03:00';
    const antes = metodos.length;
    await as.runAssinaturas({ dry: true, log: () => {}, opc: { fetchFn } });
    assert.ok(!metodos.slice(antes).some(m => m.startsWith('POST')));
  } finally { delete process.env.SF_AGORA; volta(); amb.limpar(); }
}));
