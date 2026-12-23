// ENV-01: o envio é anotado NA HORA de cada mensagem. Se o robô reinicia no meio do job e alguém
// clica em "Rodar agora", quem já recebeu não recebe de novo. O "Não enviar" que a equipe marca no
// painel com o job rodando também vale (ALU-07) e não se perde quando o job grava.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado, semEsperas } = require('../ajuda');

const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const soma = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const TEL = (i) => `556299999000${i}`;

// Roda o job e "desliga o robô" quando a 2ª mensagem vai sair (nunca responde); depois roda de novo.
async function interromper(rodar, wa) {
  const enviar = wa.sendTexto; let n = 0, parou;
  const caiu = new Promise((ok) => { parou = ok; });
  wa.sendTexto = async (...a) => { if (++n === 2) { parou(); return new Promise(() => {}); } return enviar(...a); };
  rodar(); await caiu;
  wa.sendTexto = enviar;
  await rodar();
  const quantas = {}; for (const e of wa.enviados) quantas[e.tel] = (quantas[e.tel] || 0) + 1;
  return quantas;
}

test('ENV-01 job interrompido no meio: vence hoje e saída dos grupos não mandam em dobro', async () => {
  const amb = ambienteIsolado(), volta = semEsperas();
  try {
    const h = hoje(), pessoas = {};
    for (const i of [1, 2, 3]) pessoas[i] = { n: `Aluna ${i}`, tel: TEL(i), c: 'SLIMFIT 3X', iv: [[soma(h, -90), h]], cs: [[soma(h, -90), h, 'SLIMFIT 3X', h, 0]] };
    amb.gravarData('alunas-ativas-historico.json', { ultimo: { dia: h, ids: [1, 2, 3] }, pessoas });
    const wa = amb.whatsappFalso();
    const log = () => {};
    assert.deepStrictEqual(await interromper(() => amb.req('vence-hoje').runVenceHoje({ log }), wa), { [TEL(1)]: 1, [TEL(2)]: 1, [TEL(3)]: 1 }, 'vence hoje');

    // saída: venceu há 8 dias, está num grupo; a pessoa retirada continua num 2º grupo (o Studio não é admin)
    for (const i of [1, 2, 3]) { const f = soma(h, -8); pessoas[i] = { n: `Aluna ${i}`, tel: TEL(i), iv: [[soma(h, -90), f]], cs: [[soma(h, -90), f, 'SLIMFIT 3X', f, 0]] }; }
    amb.gravarData('alunas-ativas-historico.json', { ultimo: { dia: h, ids: [] }, pessoas });
    wa.enviados.length = 0;
    const fora = new Set();
    wa.getCommonGroups = async (t) => [{ id: 'a', name: 'Turma' }, { id: 'b', name: 'Avisos' }].filter((g) => !fora.has(t + g.id));
    wa.removerDoGrupo = async (g, t) => { if (g === 'b') throw Object.assign(new Error('não é admin'), { code: 'NAO_ADMIN' }); fora.add(t + g); };
    const r = await interromper(() => amb.req('saidas-grupos').runSaidasGrupos({ log }).catch(() => {}), wa);
    assert.strictEqual(r[TEL(1)], 1, 'saída dos grupos');
    assert.ok(amb.req('saidas-grupos').lerRegistro().feitos[`1|${soma(h, -8)}`], 'anotada na hora');
  } finally { volta(); amb.limpar(); }
});

test('ENV-01 ALU-07 contrato sem assinatura: interrompido não repete, e "Não enviar" marcado com o job rodando vale', async () => {
  const amb = ambienteIsolado(), volta = semEsperas();
  try {
    const wa = amb.whatsappFalso(), log = () => {}, h = hoje();
    const evo = amb.req('pagamento/evo-api');
    evo.configurado = () => true;
    evo.paginado = async () => [1, 2, 3, 4].map((i) => ({ idMember: i, firstName: `Aluna${i}`, memberships: [{ idMemberMembership: 10 + i, name: 'SLIMFIT 3X', startDate: soma(h, -5), endDate: soma(h, 90), signedTerms: false, contractSigningUrl: 'https://exemplo.com/assinar' }] }));
    evo.chamar = async (u) => ({ contacts: [{ contactType: 'Celular', description: TEL(u.split('/').pop()) }] });
    const as = amb.req('assinaturas');
    const enviar = wa.sendTexto; let tirou = false;
    wa.sendTexto = async (...a) => { if (!tirou) { tirou = true; as.excluir('4', 'Aluna4'); } return enviar(...a); };
    assert.deepStrictEqual(await interromper(() => as.runAssinaturas({ log }), wa), { [TEL(1)]: 1, [TEL(2)]: 1, [TEL(3)]: 1 }, 'a 4 foi tirada pela equipe no meio');
  } finally { volta(); amb.limpar(); }
});

test('ENV-01 ALU-03 boas-vindas: "Não enviar" marcado com o job rodando vale e não se perde; serve para aluna do Fitily (id com letras)', async () => {
  const amb = ambienteIsolado(), volta = semEsperas();
  try {
    const h = hoje(), pessoas = {}, wa = amb.whatsappFalso(), log = () => {};
    const ids = ['101', 'cmf0abc-1', '103'];
    ids.forEach((id, i) => { pessoas[id] = { n: `Aluna ${i}`, tel: TEL(i), c: 'SLIMFIT 3X', iv: [[h, soma(h, 90)]], cs: [[h, soma(h, 90), 'SLIMFIT 3X', soma(h, 90), 0]] }; });
    amb.gravarData('alunas-ativas-historico.json', { ultimo: { dia: h, ids }, pessoas });
    amb.gravarData('boas-vindas-cfg.json', { desde: soma(h, -1) });
    const bv = amb.req('boas-vindas'), fila = bv.entradas().map((x) => x.id);
    assert.strictEqual(fila.length, 3);
    const enviar = wa.sendTexto; let tirou = false;
    wa.sendTexto = async (...a) => { if (!tirou) { tirou = true; bv.excluir({ id: 'cmf0abc-1', inicio: h, nome: 'x' }); } return enviar(...a); };
    if (fila[0] === 'cmf0abc-1') tirou = true;
    await bv.runBoasVindas({ log });
    assert.ok(!wa.enviados.some((e) => e.tel === TEL(1)), 'tirada pela equipe: não recebeu');
    assert.strictEqual(wa.enviados.length, 2);
    assert.strictEqual(bv.lerReg().feitos[`cmf0abc-1|${h}`].excluida, true, 'a marca ficou');
  } finally { volta(); amb.limpar(); }
});

test('FUP-02 faltou (no-show): manda para quem faltou e tem telefone; o aviso diz o período certo (manhã ou tarde)', async () => {
  const amb = ambienteIsolado(), volta = semEsperas();
  try {
    const wa = amb.whatsappFalso(); wa.initWhatsApp = async () => {};
    const pedidos = [], avisos = [];
    amb.req('fonte-robo').novoLeitor = () => ({ init: async () => {}, login: async () => {}, close: async () => {},
      getTodayNoShowClasses: async (p) => { pedidos.push(p); return [{ name: 'Ana Lima', time: '18:00', phone: TEL(1) }, { name: 'Bia', phone: 'N/A' }]; } });
    amb.req('notificar').alertarResumo = (t) => avisos.push(t);
    const ns = amb.req('follow-up-no-show');
    const r = await ns.runNoShowAfternoon();
    assert.deepStrictEqual([r.enviadas, r.puladas, r.falhas], [1, 1, 0]);
    assert.strictEqual(wa.enviados[0].tel, TEL(1));
    await ns.runNoShowMorning();
    assert.deepStrictEqual(pedidos, ['afternoon', 'morning']);
    assert.match(avisos[0], /Tarde/, 'antes o aviso da tarde saía como "Manhã"');
    assert.match(avisos[1], /Manhã/);
  } finally { volta(); amb.limpar(); }
});

test('DAD-06 arquivo de estado é trocado de uma vez: falha no meio deixa o antigo inteiro e não sobra resto', () => {
  const amb = ambienteIsolado();
  try {
    const { gravarInteiro } = amb.req('gravar-inteiro'), arq = path.join(amb.data, 'nova', 'estado.json');
    gravarInteiro(arq, '{"a":1}');
    assert.strictEqual(fs.readFileSync(arq, 'utf8'), '{"a":1}');
    const escrever = fs.writeFileSync; // disco cheio: grava só um pedaço e falha
    fs.writeFileSync = (f, c, ...r) => { escrever(f, String(c).slice(0, 3), ...r); throw new Error('sem espaço'); };
    try { assert.throws(() => gravarInteiro(arq, '{"a":2,"b":3}'), /sem espaço/); } finally { fs.writeFileSync = escrever; }
    assert.strictEqual(fs.readFileSync(arq, 'utf8'), '{"a":1}');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(arq)), ['estado.json']);
  } finally { amb.limpar(); }
});

test('DAD-06 ENV-01 SOF-02 na SoFIA: campanhas, conversas e "já cobrada" são trocadas de uma vez; a campanha anota o envio na hora', () => {
  const ts = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  for (const v of ['CAMP_FILE', 'CONVERSAS_FILE', 'HISTORICO_FILE', 'STATUS_FILE', 'LID_MAP_FILE']) {
    assert.ok(ts.includes(`gravarInteiro(${v},`), v);
    assert.ok(!ts.includes(`fs.writeFileSync(${v},`), v);
  }
  assert.match(ts, /function marcarCobrancaEnviada[\s\S]{0,420}gravarInteiro\(arq,/);
  const tick = ts.slice(ts.indexOf('async function tickCampanha'), ts.indexOf('carregarCampanhas();\nsetInterval'));
  assert.match(tick, /c\.enviados\.push\([\s\S]{0,200}\n\s+salvarCampanhas\(\);[\s\S]{0,40}ENV-01/, 'grava antes de qualquer outra coisa');
});

test('ENV-02 resumo do dia: parte que não deu para ler no EVO aparece como "não consegui ler", nunca como "nenhuma"', async () => {
  const amb = ambienteIsolado(), volta = semEsperas();
  try {
    const wa = amb.whatsappFalso(); wa.initWhatsApp = async () => {};
    const falha = async () => { throw new Error('Navigation timeout'); };
    amb.req('fonte-robo').novoLeitor = () => ({ ehFitily: false, page: null, init: async () => {}, login: async () => {}, close: async () => {}, sleep: async () => {}, navigateToExperimental: async () => {}, changeDateFilter: async () => {},
      extractClassList: async () => [{ name: 'Ana Lima', time: '07:00', status: 'Presença' }], getReposicoesGrade: async () => [], getContratosDoDia: falha, getRescisoesDoDia: falha, getAgendadasNaData: async () => [] });
    amb.req('suspensoes').coletarTrancamentos = async () => [];
    const r = await amb.req('resumo-dia').runResumoDia();
    assert.strictEqual(r.enviado, true);
    const t = wa.enviados[0].texto;
    assert.match(t, /Fechou contrato\*\n_⚠️ não consegui ler no EVO/);
    assert.match(t, /Rescisões\*\n_⚠️ não consegui ler no EVO/);
    assert.match(t, /Reposições\*\n_nenhuma reposição hoje_/, 'o que leu e está vazio continua "nenhuma"');
    assert.match(t, /Ana Lima/);
  } finally { volta(); amb.limpar(); }
});
