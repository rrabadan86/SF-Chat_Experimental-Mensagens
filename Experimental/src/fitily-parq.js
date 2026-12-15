'use strict';
/**
 * fitily-parq.js — link do PAR-Q (ficha de saúde) nas mensagens automáticas, na loja que
 * virou para o Fitily (FIT-10, decisão do dono, 14/12/2026).
 *
 * Vai no FIM da confirmação do agendamento, da confirmação da aula (hoje/amanhã) e das
 * boas-vindas, SÓ para quem está com o PAR-Q pendente no Fitily (parq.status = "pending").
 * Quem já preencheu ("signed") nunca recebe. Sem o campo parq na API (versão antiga do
 * Fitily), nada muda: a mensagem sai sem o link.
 *
 * O link é GERADO por um pedido que grava (POST /students/{id}/parq-link, vale 7 dias) e
 * cada link novo CANCELA o anterior: o robô gera uma vez e reaproveita enquanto vale
 * (data/fitily-parq-links.json, sem telefone). Se o Fitily recusar (409: sem data de
 * nascimento, já preenchido, loja em implantação), a mensagem sai sem o link e o motivo
 * fica em data/fitily-parq-pendencias.json, que o resumo do dia mostra à equipe.
 * NUNCA impede a mensagem principal: qualquer erro aqui vira "sem link".
 */
const fs = require('fs');
const path = require('path');
const api = require('./fitily-api');
const { agora: agoraRelogio, hojeSP } = require('./relogio');

const DATA = path.resolve(__dirname, '..', 'data');
const LINKS = path.join(DATA, 'fitily-parq-links.json');
const PEND = path.join(DATA, 'fitily-parq-pendencias.json');
const MARGEM_MS = 12 * 3600e3; // link que vence em menos de 12 h não é reaproveitado
const CHAVE_JOB = 'parqLink';    // liga/desliga no painel (cartão "PAR-Q — link da ficha de saúde")

function lerJson(arq, padrao) { try { const o = JSON.parse(fs.readFileSync(arq, 'utf8')); return o && typeof o === 'object' ? o : padrao; } catch (_) { return padrao; } }
function gravarJson(arq, o) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = arq + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2));
  fs.renameSync(tmp, arq);
}

/** 'signed' | 'pending' | '' (sem o campo = Fitily ainda não informa). */
function situacao(parq) {
  const s = parq && typeof parq === 'object' ? String(parq.status || '') : '';
  return s === 'signed' || s === 'pending' ? s : '';
}

/** Por que o Fitily não gerou o link (409 e outros), em português. */
function motivoDoErro(e) {
  const c = String((e && e.codigo) || '').toUpperCase();
  if (/BIRTH|NASC/.test(c)) return 'sem data de nascimento no Fitily';
  if (/SIGNED|ALREADY|DONE/.test(c)) return 'já preenchido';
  if (/ONBOARD|IMPLANT|SETUP/.test(c)) return 'loja ainda em implantação no Fitily';
  return 'o Fitily não gerou o link' + (e && e.status ? ' (' + e.status + (c ? ' ' + c : '') + ')' : '');
}

function anotarPendencia(pessoaId, nome, motivo) {
  const o = lerJson(PEND, { itens: [] });
  const hoje = hojeSP();
  const limite = new Date(Date.parse(hoje + 'T12:00:00Z') - 30 * 864e5).toISOString().slice(0, 10);
  o.itens = (Array.isArray(o.itens) ? o.itens : []).filter(x => x.dia >= limite && !(x.id === pessoaId && x.dia === hoje));
  o.itens.push({ dia: hoje, id: String(pessoaId || ''), nome: String(nome || '').slice(0, 80), motivo });
  gravarJson(PEND, o);
}
/** Pendências do dia (para o resumo): [{ nome, motivo }]. */
function pendenciasDoDia(dia = hojeSP()) {
  return (lerJson(PEND, { itens: [] }).itens || []).filter(x => x.dia === dia).map(x => ({ nome: x.nome, motivo: x.motivo }));
}

/** Link para mandar agora: o nosso ainda valendo, ou um novo. '' quando o Fitily recusa. */
async function linkPara(pessoaId, { nome = '', opc = {} } = {}) {
  const links = lerJson(LINKS, {});
  const l = links[pessoaId];
  if (l && l.url && Date.parse(l.expiresAt || '') - agoraRelogio() > MARGEM_MS) return l.url;
  const k = api.chave();
  if (!k || String(process.env.PAINEL_DEMO || '') === '1') return '';
  const f = opc.fetchFn || fetch;
  const url = api.base() + '/v1/integrations/students/' + encodeURIComponent(pessoaId) + '/parq-link';
  let r, j = null;
  try { r = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + k, Accept: 'application/json', 'Content-Type': 'application/json' }, body: '{}' }); }
  catch (e) { return ''; } // erro de rede: não repete (gravação), a próxima mensagem tenta de novo
  try { j = await r.json(); } catch (_) {}
  if (!r.ok || !j || !j.url) {
    const e = api.erroFitily(r.status, j, 'O Fitily não gerou o link do PAR-Q');
    const motivo = motivoDoErro(e);
    if (motivo !== 'já preenchido') anotarPendencia(pessoaId, nome, motivo);
    return '';
  }
  links[pessoaId] = { url: String(j.url), expiresAt: String(j.expiresAt || ''), em: new Date().toISOString() };
  gravarJson(LINKS, links);
  return String(j.url);
}

/**
 * Texto para pôr no fim da mensagem ('' quando não vai link). Recebe o que o job já tem
 * (id da pessoa e parq vindos de /trials ou /students); sem isso, procura pelo telefone
 * em /contacts.
 */
async function complemento({ telefone = '', pessoaId = '', parq, nome = '', opc = {} } = {}) {
  try {
    if (!require('./fonte-robo').ehFitily()) return '';
    if (!require('./jobs-ativos').ativo(CHAVE_JOB)) return '';
    let id = String(pessoaId || ''), st = situacao(parq);
    if (!id || !st) {
      const c = await api.contato(telefone, opc);
      if (!c || !c.id || c.kind === 'none') return '';
      id = String(c.id); st = situacao(c.parq); nome = nome || c.name || '';
    }
    if (st !== 'pending') return '';
    const link = await linkPara(id, { nome, opc });
    if (!link) return '';
    return '\n\n' + require('./mensagens').render('parq_link', { link });
  } catch (e) {
    console.log('   📋 PAR-Q: mensagem sai sem o link — ' + ((e && e.message) || e));
    return '';
  }
}

module.exports = { complemento, linkPara, situacao, motivoDoErro, pendenciasDoDia, LINKS, PEND, CHAVE_JOB };
