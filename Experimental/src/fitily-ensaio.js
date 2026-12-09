'use strict';
/**
 * fitily-ensaio.js — ENSAIO da virada para o Fitily (FIT-07).
 *
 * Lê o Fitily com as mesmas listas que o robô vai usar depois da virada e mostra, por
 * envio, quem receberia a mensagem hoje. NUNCA envia, não enfileira, não grava no
 * Fitily nem no EVO e não mexe no histórico das experimentais: só grava o próprio
 * arquivo (data/fitily-ensaio.json) para a tela WhatsApp → Configuração → Sistema de
 * gestão. Serve para conferir o Fitily antes de ligar a loja nele.
 * Celular: o arquivo guarda só se tem ou não (não o número).
 */
const fs = require('fs');
const path = require('path');
const api = require('./fitily-api');
const listas = require('./fitily-alunas');
const { FitilyScraper, somarDias } = require('./fitily-scraper');
const { hojeSP } = require('./relogio');

const DATA = path.resolve(__dirname, '..', 'data');
const ARQ = path.join(DATA, 'fitily-ensaio.json');

const ENVIOS = [
  ['expHoje', '📅 Confirmação da experimental de hoje'],
  ['expAmanha', '📅 Confirmação da experimental de amanhã'],
  ['aniversario', '🎂 Aniversário (alunas)'],
  ['aniversarioEx', '🎂 Aniversário (ex-alunas)'],
  ['renovacao', '🔁 Renovação (vence em breve)'],
  ['ausentes', '😢 Ausentes (lista da equipe)'],
  ['cobranca', '💰 Cobrança (saldo devedor)'],
];

function lerJson(arq, padrao) { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (_) { return padrao; } }
function gravar(o, arq = ARQ) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq + '.tmp', JSON.stringify(o), 'utf8');
  fs.renameSync(arq + '.tmp', arq);
}
function ultimo(arq = ARQ) { return lerJson(arq, null); }

const temCel = (t) => !!String(t || '').replace(/\D/g, '') && t !== 'N/A';

// Monta o ensaio. `apiMod`/`opc` permitem fetch falso nos testes.
async function montar({ hoje = hojeSP(), opc = {}, env = process.env, apiMod = api, diasCobranca } = {}) {
  const itens = [], erros = [];
  const add = (envio, nome, detalhe, telefone) => itens.push({ envio, nome: String(nome || '').trim(), detalhe: detalhe || '', celular: temCel(telefone) });
  const passo = async (envio, fn) => { try { await fn(); } catch (e) { erros.push({ envio, erro: (e && e.message) || String(e) }); } };

  const leitor = new FitilyScraper(opc);
  for (const [envio, iso] of [['expHoje', hoje], ['expAmanha', somarDias(hoje, 1)]]) {
    await passo(envio, async () => {
      for (const c of await leitor._experimentais(iso)) if (c.fitilyStatus === 'booked') add(envio, c.name, `${c.time} · ${c.activity || 'aula experimental'}`, c.phone);
    });
  }

  let todas = null;
  await passo('alunas', async () => { todas = await apiMod.alunas('all', opc); });
  if (todas) {
    const o = Object.assign({}, opc, { hoje, env, todas });
    await passo('aniversario', async () => { for (const a of await listas.aniversariantesHoje(o)) add('aniversario', a.nome, '', a.telefone); });
    await passo('aniversarioEx', async () => { for (const a of await listas.exAlunasAniversarioHoje(o)) add('aniversarioEx', a.nome, '', a.telefone); });
    await passo('renovacao', async () => {
      const dias = require('./renovacao-config').diasAntes();
      const alvo = somarDias(hoje, dias);
      for (const c of await listas.contratosVencendo(alvo, alvo, o)) add('renovacao', c.nome, `${c.contrato} · vence ${c.vencimento}`, c.telefone);
    });
    await passo('ausentes', async () => {
      const dias = parseInt(env.AUSENTES_DIAS || '10', 10);
      const r = await listas.ausentes(dias, o);
      for (const a of r.ausentes) add('ausentes', a.nome, `última presença ${a.ultima}`, a.telefone);
    });
  }
  await passo('cobranca', async () => {
    const dias = diasCobranca != null ? diasCobranca : require('./inadimplentes-config').lerDias();
    for (const r of await require('./fitily-cobranca').lerInadimplentes({ diasMin: dias, opc, hoje })) {
      add('cobranca', r.nome, `venceu ${r.vencimentoFmt} · ${r.diasAtraso} dias · R$ ${r.valor.toFixed(2).replace('.', ',')}`, r.celular);
    }
  });

  const totais = {};
  for (const [k] of ENVIOS) totais[k] = itens.filter(i => i.envio === k).length;
  return { ok: erros.length === 0, em: Date.now(), hoje, totais, itens, erros };
}

let _rodando = null;
async function rodar(op = {}) {
  if (_rodando) return _rodando;
  _rodando = (async () => {
    if (!(op.apiMod || api).chave()) return { ok: false, erro: 'A chave do Fitily ainda não foi salva nesta unidade.' };
    const t0 = Date.now();
    const r = await montar(op);
    r.duracaoMs = Date.now() - t0;
    if (op.gravarEm !== false) gravar(r, op.arq);
    return r;
  })();
  try { return await _rodando; } finally { _rodando = null; }
}

module.exports = { ARQ, ENVIOS, montar, rodar, ultimo, gravar };
