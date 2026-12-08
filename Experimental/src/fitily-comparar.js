/**
 * fitily-comparar.js — MODO COMPARAÇÃO da migração EVO → Fitily (etapa 1).
 *
 * Lê o Fitily (só leitura, FIT-01) e compara com o que o robô já tem do EVO:
 *   - alunas ativas: data/alunas-ativas-historico.json (foto das 05:25, ids do EVO);
 *     no Fitily cada aluna traz o mesmo id do EVO (evoId), então a conferência é exata;
 *   - aulas experimentais dos últimos 14 dias: data/experimentais-historico.json;
 *   - mensalidades: só os totais do Fitily (a cobrança do robô lê a tela do EVO).
 * Grava data/fitily-comparacao.json para a tela WhatsApp → Configuração → Sistema de gestão.
 *
 * FIT-04: a comparação nunca envia mensagem nem grava no Fitily ou no EVO; só lê e
 * grava o próprio arquivo. Roda todo dia às 06:20 (scheduler) e no botão "Comparar agora".
 */
const fs = require('fs');
const path = require('path');
const api = require('./fitily-api');
const { hojeSP } = require('./relogio');

const DATA = path.resolve(__dirname, '..', 'data');
const ARQ = path.join(DATA, 'fitily-comparacao.json');
const ARQ_ATIVAS = path.join(DATA, 'alunas-ativas-historico.json');
const ARQ_EXP = path.join(DATA, 'experimentais-historico.json');
const DIAS_EXP = 14;

const lerJson = (arq, padrao) => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')) || padrao; } catch (_) { return padrao; } };
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const primeiroNome = (s) => norm(s).split(' ')[0] || '';
const somaDias = (dia, n) => new Date(new Date(dia + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const diaIso = (d) => { const s = String(d || ''); const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : s.slice(0, 10); };
const hora5 = (h) => { const m = String(h || '').match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, '0') + ':' + m[2] : ''; };

// Mesmos contratos ignorados da foto das ativas (run_ativas_foto.py): Circuito e VIP não contam.
function ignorados(env = process.env) {
  return String(env.ATIVAS_IGNORAR_CONTRATOS || 'circuito,vip').split(',').map(x => norm(x)).filter(Boolean);
}
function contratoValeHoje(c, hoje, ign) {
  if (!c || !c.startDate || !c.endDate) return false;
  if (String(c.startDate).slice(0, 10) > hoje || String(c.endDate).slice(0, 10) < hoje) return false;
  if (c.cancelledAt && String(c.cancelledAt).slice(0, 10) <= hoje) return false;
  const plano = norm(c.planName);
  return !ign.some(x => plano.includes(x));
}
// Ativa no Fitily pelo mesmo critério da foto do EVO: ativa ou trancada, com contrato
// SlimFit valendo hoje.
function ativaNoFitily(s, hoje, ign) {
  return (s.personStatus === 'ativa' || s.personStatus === 'trancada') && (s.contracts || []).some(c => contratoValeHoje(c, hoje, ign));
}
function rotuloFitily(s, hoje, ign) {
  if (!s) return 'não está no Fitily';
  const st = { ativa: 'ativa', trancada: 'trancada', a_iniciar: 'a iniciar', ex_aluna: 'ex-aluna' }[s.personStatus] || (s.personStatus || 'sem status');
  if ((s.personStatus === 'ativa' || s.personStatus === 'trancada') && !(s.contracts || []).some(c => contratoValeHoje(c, hoje, ign))) return st + ', sem contrato SlimFit valendo hoje';
  return st;
}
function planoVigente(s, hoje, ign) {
  const c = (s.contracts || []).find(x => contratoValeHoje(x, hoje, ign));
  return c ? String(c.planName || '') : '';
}

function compararAlunas(fitily, foto, hoje, ign) {
  const ult = (foto && foto.ultimo) || {};
  const pessoas = (foto && foto.pessoas) || {};
  const idsEvo = new Set((ult.ids || []).map(String));
  const porEvoId = new Map();
  for (const s of fitily) if (s.evoId != null) porEvoId.set(String(s.evoId), s);
  const ativasF = fitily.filter(s => ativaNoFitily(s, hoje, ign));
  const idsF = new Set(ativasF.filter(s => s.evoId != null).map(s => String(s.evoId)));
  const soEvo = [...idsEvo].filter(id => !idsF.has(id)).map(id => ({
    id, nome: (pessoas[id] && pessoas[id].n) || (porEvoId.get(id) && porEvoId.get(id).name) || ('id ' + id),
    fitily: rotuloFitily(porEvoId.get(id), hoje, ign),
  }));
  const soFitily = ativasF.filter(s => s.evoId == null || !idsEvo.has(String(s.evoId))).map(s => ({
    id: s.evoId != null ? String(s.evoId) : '', nome: s.name || '', plano: planoVigente(s, hoje, ign),
    evo: s.evoId == null ? 'cadastrada só no Fitily' : 'não está nas ativas do EVO',
  }));
  const porNome = (a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR');
  return {
    evo: { total: idsEvo.size, dia: ult.dia || '' },
    fitily: { total: ativasF.length, pessoas: fitily.length, porStatus: fitily.reduce((m, s) => { m[s.personStatus || '?'] = (m[s.personStatus || '?'] || 0) + 1; return m; }, {}) },
    emAmbos: [...idsEvo].filter(id => idsF.has(id)).length,
    soEvo: soEvo.sort(porNome), soFitily: soFitily.sort(porNome),
  };
}

const SIT_FITILY = { booked: 'agendada', attended: 'veio', no_show: 'faltou', cancelled: 'cancelada' };
function situacaoEvo(status) { try { return require('./experimentais-hist').situacao(status); } catch (_) { return 'agendada'; } }

function compararExperimentais(trials, hist, de, ate) {
  const evo = Object.values((hist && hist.aulas) || {}).map(a => ({ dia: diaIso(a.dia), hora: hora5(a.hora), nome: a.nome || '', id: a.id != null ? String(a.id) : '', sit: situacaoEvo(a.status) }))
    .filter(a => a.dia >= de && a.dia <= ate);
  const fit = trials.map(t => ({ dia: diaIso(t.date), hora: hora5(t.startTime), nome: (t.person && t.person.name) || '', id: t.person && t.person.evoId != null ? String(t.person.evoId) : '', sit: SIT_FITILY[t.status] || String(t.status || '') }))
    .filter(a => a.dia >= de && a.dia <= ate);
  const livres = new Set(fit.map((_, i) => i));
  const pares = [], soEvo = [];
  const casa = (a, b, nivel) => a.dia === b.dia && (
    nivel === 0 ? (a.id && b.id && a.id === b.id)
      : nivel === 1 ? (a.hora === b.hora && primeiroNome(a.nome) && primeiroNome(a.nome) === primeiroNome(b.nome))
        : (norm(a.nome) && norm(a.nome) === norm(b.nome)));
  const pendentes = evo.slice();
  for (const nivel of [0, 1, 2]) {
    for (let i = pendentes.length - 1; i >= 0; i--) {
      const a = pendentes[i];
      const j = [...livres].find(k => casa(a, fit[k], nivel));
      if (j !== undefined) { pares.push([a, fit[j]]); livres.delete(j); pendentes.splice(i, 1); }
    }
  }
  soEvo.push(...pendentes);
  const soFitily = [...livres].map(k => fit[k]);
  const ord = (a, b) => (a.dia + a.hora).localeCompare(b.dia + b.hora) || a.nome.localeCompare(b.nome, 'pt-BR');
  const limpa = (a) => ({ dia: a.dia, hora: a.hora, nome: a.nome, situacao: a.sit });
  return {
    de, ate, evo: evo.length, fitily: fit.length, emAmbos: pares.length,
    soEvo: soEvo.sort(ord).map(limpa), soFitily: soFitily.sort(ord).map(limpa),
    situacaoDiferente: pares.filter(([a, b]) => a.sit !== b.sit).map(([a, b]) => ({ dia: a.dia, hora: a.hora, nome: a.nome, evo: a.sit, fitily: b.sit })).sort(ord),
  };
}

function resumirCobrancas(itens, hoje) {
  const r = { vencidas: 0, vencidasCents: 0, aVencer: 0, aVencerCents: 0, pagas: 0, pagasCents: 0 };
  for (const c of itens) {
    const v = Number(c.amountCents) || 0;
    if (c.status === 'overdue') { r.vencidas++; r.vencidasCents += v; }
    else if (c.status === 'pending' && String(c.dueDate || '') >= hoje) { r.aVencer++; r.aVencerCents += v; }
    else if (c.status === 'paid') { r.pagas++; r.pagasCents += v; }
  }
  return r;
}

// Comparação pura (sem rede nem arquivo): fácil de testar.
function comparar({ alunasFitily = [], trials = [], cobrancas = [], aulas = [], fotoEvo = {}, histEvo = {}, hoje = hojeSP(), env = process.env } = {}) {
  const ign = ignorados(env);
  const de = somaDias(hoje, -DIAS_EXP), ate = somaDias(hoje, -1);
  return {
    hoje,
    alunas: compararAlunas(alunasFitily, fotoEvo, hoje, ign),
    experimentais: compararExperimentais(trials, histEvo, de, ate),
    cobrancas: Object.assign({ de: somaDias(hoje, -60), ate: somaDias(hoje, 10) }, resumirCobrancas(cobrancas, hoje)),
    aulas: { de: hoje, ate: somaDias(hoje, 6), total: aulas.length, circuito: aulas.filter(a => /circuito/i.test(String(a.classTypeCode || a.classTypeName || ''))).length },
  };
}

function gravar(o, arq = ARQ) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const tmp = arq + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o), 'utf8');
  fs.renameSync(tmp, arq);
}
function ultima(arq = ARQ) { return lerJson(arq, null); }

let _rodando = null;
// Lê o Fitily, compara e grava. Sem chave: não faz nada (devolve o motivo).
async function rodar({ hoje = hojeSP(), apiMod = api } = {}) {
  if (_rodando) return _rodando;
  _rodando = (async () => {
    const t0 = Date.now();
    if (!apiMod.chave()) return { ok: false, semChave: true, erro: 'A chave do Fitily ainda não foi salva nesta unidade.' };
    try {
      const alunasFitily = await apiMod.alunas('all');
      const trials = await apiMod.experimentais(somaDias(hoje, -DIAS_EXP), somaDias(hoje, -1));
      const cobr = await apiMod.cobrancas(somaDias(hoje, -60), somaDias(hoje, 10));
      const aulas = await apiMod.aulas(hoje, somaDias(hoje, 6));
      const r = Object.assign({ ok: true, em: Date.now(), duracaoMs: Date.now() - t0 },
        comparar({ alunasFitily, trials, cobrancas: cobr, aulas, fotoEvo: lerJson(ARQ_ATIVAS, {}), histEvo: lerJson(ARQ_EXP, {}), hoje }));
      gravar(r);
      return r;
    } catch (e) {
      const ant = ultima() || {};
      const r = Object.assign({}, ant, { ok: false, erro: (e && e.message) || String(e), erroEm: Date.now() });
      try { gravar(r); } catch (_) {}
      return r;
    }
  })();
  try { return await _rodando; } finally { _rodando = null; }
}

module.exports = { ARQ, DIAS_EXP, comparar, compararAlunas, compararExperimentais, resumirCobrancas, ativaNoFitily, contratoValeHoje, ignorados, rodar, ultima, gravar };

if (require.main === module) {
  rodar().then(r => { console.log(r.ok ? `Fitily × EVO: ativas ${r.alunas.evo.total} × ${r.alunas.fitily.total}, experimentais ${r.experimentais.evo} × ${r.experimentais.fitily}` : 'Fitily: ' + r.erro); process.exit(r.ok ? 0 : 1); });
}
