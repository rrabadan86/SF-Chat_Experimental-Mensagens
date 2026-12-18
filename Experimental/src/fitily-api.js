/**
 * fitily-api.js — ligação com a API do Fitily (o sistema de gestão da franquia que
 * substitui o EVO). Especificação: docs/migracao-evo/fitily-openapi.json.
 *
 * ETAPA 1 da migração: SÓ LEITURA (regra FIT-01). Aqui só existe GET — agendar,
 * cadastrar lead e gerar link de assinatura chegam numa etapa seguinte, com regra própria.
 *
 * .env do Experimental (por unidade, NUNCA no Git — DAD-01):
 *   FITILY_API_KEY=ffk_...      ← criada pela gerente no Fitily (Ferramentas → Integrações);
 *                                  salva pelo painel (WhatsApp → Configuração → Sistema de gestão)
 *   FITILY_API_URL=...          ← opcional (padrão https://api.fitily.com.br)
 *
 * A chave é relida do .env a cada uso (vale sem reiniciar), como a do autenticador do EVO.
 * Limite da API: 5 pedidos por segundo → um pedido de cada vez, com folga (FIT-03).
 */
const path = require('path');

const ENV_EXP = path.resolve(__dirname, '..', '.env');
const PREFIXO = '/v1/integrations';
const INTERVALO_MS = 250;      // ≤ 4 pedidos/s (a API aceita 5)
const MAX_DIAS = 62;           // períodos de /trials, /sales, /cancellations, /charges
const MAX_PAGINAS = 100;       // 100 × 200 = 20 mil alunas — trava de segurança

function chave(arq = ENV_EXP) {
  let v = '';
  try { v = require('./env-arquivo').ler('FITILY_API_KEY', arq); } catch (_) {}
  // .env de OUTRA loja (SOF-21): só a chave de lá — nunca a desta, que está na memória do processo
  if (arq && path.resolve(arq) !== path.resolve(ENV_EXP)) return String(v || '').trim();
  return String(v || process.env.FITILY_API_KEY || '').trim();
}
function base() { return String(process.env.FITILY_API_URL || 'https://api.fitily.com.br').replace(/\/+$/, ''); }
// O que a pessoa colou parece uma chave do Fitily? (começa com ffk_, sem espaço)
function pareceChave(s) { return /^ffk_[A-Za-z0-9_-]{8,300}$/.test(String(s || '').trim()); }

// Erro com mensagem para o dono + o código HTTP e o código da API.
function erroFitily(status, corpo, padrao) {
  const cod = corpo && corpo.error && (corpo.error.code || corpo.error.type) || (corpo && corpo.code) || '';
  const msgApi = corpo && corpo.error && corpo.error.message || (corpo && corpo.message) || '';
  let msg = padrao || 'O Fitily respondeu com erro';
  if (status === 401) msg = 'O Fitily recusou a chave (confira se a chave é desta unidade e se não foi apagada no Fitily).';
  else if (status === 403) msg = 'A chave do Fitily não tem permissão para esta leitura (peça "leitura e escrita" ao criar a chave).';
  else if (status === 429) msg = 'O Fitily pediu para ir mais devagar (limite de pedidos).';
  else if (status >= 500) msg = 'O Fitily está fora do ar ou com erro (' + status + ').';
  else if (status) msg += ' (' + status + (msgApi ? ': ' + msgApi : '') + ')';
  const e = new Error(msg);
  e.status = status || 0; e.codigo = cod;
  return e;
}

let _fila = Promise.resolve();
let _ultimo = 0;
const esperar = (ms) => new Promise(r => setTimeout(r, ms));

// GET em uma rota da API. `params`: objeto de query. Devolve o JSON.
// Um pedido de cada vez; 429 e erro 5xx/rede tentam de novo (até 3 vezes).
function ler(rota, params, opc = {}) {
  const tarefa = _fila.then(() => lerAgora(rota, params, opc));
  _fila = tarefa.catch(() => {});
  return tarefa;
}
async function lerAgora(rota, params, { tentativas = 3, timeoutMs = 30000, fetchFn, arq } = {}) { // arq: o .env de OUTRA loja (SoFIA de duas lojas, SOF-21)
  if (String(process.env.PAINEL_DEMO || '') === '1') throw erroFitily(0, null, 'Na demonstração o painel não fala com o Fitily.');
  const k = chave(arq);
  if (!k) throw erroFitily(0, null, 'A chave do Fitily ainda não foi salva nesta unidade.');
  const q = new URLSearchParams();
  for (const [n, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') q.set(n, String(v));
  const url = base() + PREFIXO + rota + (q.toString() ? '?' + q : '');
  const f = fetchFn || fetch;
  let ultimoErro = null;
  for (let t = 1; t <= tentativas; t++) {
    const falta = _ultimo + INTERVALO_MS - Date.now();
    if (falta > 0) await esperar(falta);
    _ultimo = Date.now();
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), timeoutMs);
    let r;
    try {
      // FIT-01: só GET nesta etapa.
      r = await f(url, { method: 'GET', headers: { Authorization: 'Bearer ' + k, Accept: 'application/json' }, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(tm);
      ultimoErro = erroFitily(0, null, 'Não consegui falar com o Fitily (' + (e && e.name === 'AbortError' ? 'demorou demais' : (e && e.message) || 'erro de rede') + ').');
      if (t < tentativas) { await esperar(1500 * t); continue; }
      throw ultimoErro;
    }
    clearTimeout(tm);
    let corpo = null;
    try { corpo = await r.json(); } catch (_) {}
    if (r.ok) return corpo;
    ultimoErro = erroFitily(r.status, corpo);
    if ((r.status === 429 || r.status >= 500) && t < tentativas) {
      const ra = Number((r.headers && r.headers.get && r.headers.get('retry-after')) || 0);
      await esperar(ra > 0 ? Math.min(ra, 30) * 1000 : 2000 * t);
      continue;
    }
    throw ultimoErro;
  }
  throw ultimoErro;
}

// Datas 'YYYY-MM-DD' → blocos de até MAX_DIAS dias.
function blocos(de, ate, max = MAX_DIAS) {
  const out = [];
  let ini = new Date(de + 'T12:00:00Z');
  const fim = new Date(ate + 'T12:00:00Z');
  while (ini <= fim) {
    const f = new Date(Math.min(fim.getTime(), ini.getTime() + (max - 1) * 864e5));
    out.push([ini.toISOString().slice(0, 10), f.toISOString().slice(0, 10)]);
    ini = new Date(f.getTime() + 864e5);
  }
  return out;
}
const itensDe = (j) => (j && Array.isArray(j.items) ? j.items : Array.isArray(j) ? j : []);

// Todas as alunas (todas as páginas). status: ativa | trancada | a_iniciar | ex_aluna | all
async function alunas(status = 'all', opc) {
  const out = [];
  let cursor = '';
  for (let p = 0; p < MAX_PAGINAS; p++) {
    const j = await ler('/students', { status, limit: 200, cursor }, opc);
    out.push(...itensDe(j));
    cursor = j && j.nextCursor;
    if (!cursor) return out;
  }
  throw erroFitily(0, null, 'O Fitily devolveu páginas demais de alunas (mais de ' + MAX_PAGINAS + ').');
}
// Rotas por período: junta os blocos de até 62 dias.
async function porPeriodo(rota, de, ate, extra, opc) {
  const out = [];
  for (const [a, b] of blocos(de, ate)) out.push(...itensDe(await ler(rota, Object.assign({ from: a, to: b }, extra || {}), opc)));
  return out;
}
const experimentais = (de, ate, opc) => porPeriodo('/trials', de, ate, null, opc);
const cobrancas = (de, ate, opc) => porPeriodo('/charges', de, ate, null, opc);
async function aulas(de, ate, opc) { return itensDe(await ler('/schedule', { from: de, to: ate }, opc)); }
const vendas = (de, ate, opc) => porPeriodo('/sales', de, ate, null, opc);
const cancelamentos = (de, ate, opc) => porPeriodo('/cancellations', de, ate, null, opc);
const resumoDia = (data, opc) => ler('/daily-summary', { date: data }, opc);
// Quem é este telefone na unidade (lead, aluna, ex-aluna ou ninguém) — com o PAR-Q (FIT-10).
const contato = (telefone, opc) => ler('/contacts', { phone: String(telefone || '').replace(/\D/g, '') }, opc);
async function origens(opc) { return itensDe(await ler('/lead-sources', null, opc)).map(o => ({ id: String(o.id), label: String(o.label || o.id) })); }

module.exports = { chave, base, pareceChave, ler, contato, alunas, experimentais, cobrancas, aulas, origens, vendas, cancelamentos, resumoDia, blocos, erroFitily, ENV_EXP, MAX_DIAS };
