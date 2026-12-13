'use strict';
/**
 * fitily-assinaturas-evo.js — Assinaturas: EVO × Fitily (FIT-09, pedido do dono em 13/12/2026).
 *
 * Na migração os contratos foram do EVO para o Fitily, mas a assinatura não foi junto: o
 * Fitily mostra "pendente"/"sem pedido" mesmo para quem assinou no EVO. A API do Fitily não
 * tem como marcar contrato como assinado (só gera link novo, que cancela o anterior), então
 * a recepção marca à mão (decisão do dono, 13/12/2026). Aqui só se monta a lista:
 *
 *   marcar      — assinou no EVO e está sem assinatura no Fitily → marcar no Fitily;
 *   naoAssinou  — não assinou no EVO → precisa assinar de verdade;
 *   ok          — assinado nos dois (ou o Fitily não exige);
 *   conferir    — não achei a aluna/o contrato no Fitily, ou o EVO não disse se assinou.
 *
 * SÓ LÊ: EVO /api/v1/members?status=1 (a lista já traz signedTerms por contrato) e Fitily
 * /students. Nunca envia mensagem nem grava no EVO ou no Fitily. O resultado fica em
 * data/fitily-assinaturas-evo.json, sem telefone nem e-mail.
 */
const fs = require('fs');
const path = require('path');
const { hojeSP } = require('./relogio');

const DATA = path.resolve(__dirname, '..', 'data');
const ARQ = path.join(DATA, 'fitily-assinaturas-evo.json');
const LISTAS = {
  marcar: '✍️ Assinou no EVO — marcar como assinado no Fitily',
  naoAssinou: '⚠️ Não assinou no EVO — precisa assinar',
  conferir: '🔎 Conferir à mão',
  ok: '✅ Assinado nos dois',
};
const SIT_FITILY = { signed: 'assinado', pending: 'pendente (link enviado)', not_requested: 'sem pedido de assinatura', not_required: 'não exige assinatura' };

const d10 = (v) => String(v || '').slice(0, 10);
function vigenteEvo(x, hoje) {
  const ini = d10(x.startDate), fim = d10(x.endDate), canc = d10(x.cancelDate);
  return !!ini && ini <= hoje && (!fim || fim >= hoje) && (!canc || canc >= hoje);
}
function vigenteFitily(c, hoje) {
  const ini = d10(c.startDate), fim = d10(c.endDate);
  return !!ini && ini <= hoje && (!fim || fim >= hoje) && !c.cancelledAt;
}
const nomeEvo = (m) => [m.firstName, m.lastName].map(s => String(s || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');

/** Cruza as ativas do EVO (lista da API) com as alunas do Fitily. Função pura (testes). */
function cruzar(ativasEvo, alunasFitily, hoje = hojeSP()) {
  const porEvoId = new Map();
  for (const a of alunasFitily || []) if (a && a.evoId != null) porEvoId.set(String(a.evoId), a);
  const itens = [];
  for (const m of ativasEvo || []) {
    const idEvo = String(m.idMember || '');
    if (!idEvo) continue;
    const nome = nomeEvo(m);
    const a = porEvoId.get(idEvo);
    const vigF = a ? (a.contracts || []).filter(c => vigenteFitily(c, hoje)) : [];
    for (const x of (m.memberships || []).filter(y => vigenteEvo(y, hoje))) {
      const idContratoEvo = String(x.idMemberMembership || x.idMembership || '');
      // contrato do Fitily: o mesmo número do EVO; senão, o que começa no mesmo dia; senão, o único valendo
      const c = vigF.find(k => k.evoId != null && idContratoEvo && String(k.evoId) === idContratoEvo)
        || vigF.find(k => d10(k.startDate) === d10(x.startDate))
        || (vigF.length === 1 ? vigF[0] : null);
      const stF = c && c.acceptance ? String(c.acceptance.status || '') : '';
      const assinadoEvo = ('signedTerms' in x) ? !!x.signedTerms : null;
      let lista, obs = '';
      if (!a) { lista = 'conferir'; obs = 'Não achei a aluna no Fitily pelo número do EVO.'; }
      else if (!c) { lista = 'conferir'; obs = 'A aluna está no Fitily, mas sem um contrato valendo que bata com o do EVO.'; }
      else if (assinadoEvo === null) { lista = 'conferir'; obs = 'O EVO não informou se este contrato foi assinado.'; }
      else if (!assinadoEvo) { lista = stF === 'signed' || stF === 'not_required' ? 'ok' : 'naoAssinou'; }
      else lista = (stF === 'signed' || stF === 'not_required') ? 'ok' : 'marcar';
      itens.push({
        lista, nome, idEvo, plano: String(x.name || (c && c.planName) || '').trim(),
        inicio: d10(x.startDate), fim: d10(x.endDate),
        assinadoEvo, aceiteEvo: d10(x.acceptanceDate || x.signedTermsDate || ''),
        fitily: c ? (SIT_FITILY[stF] || stF || '—') : (a ? 'sem contrato valendo' : 'não achei no Fitily'),
        contratoFitily: c ? String(c.contractId || '') : '', obs,
      });
    }
  }
  itens.sort((p, q) => p.nome.localeCompare(q.nome, 'pt-BR'));
  const totais = {};
  for (const k of Object.keys(LISTAS)) totais[k] = itens.filter(i => i.lista === k).length;
  return { totais, itens };
}

function ultima(arq = ARQ) { try { const o = JSON.parse(fs.readFileSync(arq, 'utf8')); return o && typeof o === 'object' ? o : null; } catch (_) { return null; } }
function gravar(o, arq = ARQ) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const tmp = arq + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 1));
  fs.renameSync(tmp, arq);
}

/** Lê o EVO e o Fitily (só leitura) e grava a comparação. */
async function rodar({ evo = require('./pagamento/evo-api'), fitily = require('./fitily-api'), hoje = hojeSP(), opc, arq = ARQ } = {}) {
  const anterior = ultima(arq);
  try {
    if (!evo.configurado()) throw new Error('não achei a chave da API do EVO (EVO_DNS/EVO_TOKEN) no .env');
    if (!fitily.chave()) throw new Error('salve a chave do Fitily antes de comparar');
    const ativas = await evo.paginado('/api/v1/members', { status: 1 });
    const alunas = await fitily.alunas('all', opc);
    const r = cruzar(ativas, alunas, hoje);
    const o = { ok: true, em: new Date().toISOString(), hoje, ativasEvo: ativas.length, ...r };
    gravar(o, arq);
    return o;
  } catch (e) {
    const erro = (e && e.message) || String(e);
    if (anterior) gravar({ ...anterior, ok: false, erro, erroEm: new Date().toISOString() }, arq);
    return { ok: false, erro };
  }
}

/** Planilha (CSV para o Excel: ponto e vírgula e BOM) de uma lista. */
function csv(lista, r = ultima()) {
  const cel = (v) => { const s = String(v == null ? '' : v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const br = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
  const cab = ['Aluna', 'Nº no EVO', 'Plano', 'Início', 'Fim', 'Assinado no EVO', 'Aceite no EVO', 'No Fitily', 'Observação'];
  const linhas = ((r && r.itens) || []).filter(i => !lista || i.lista === lista).map(i => [i.nome, i.idEvo, i.plano, br(i.inicio), br(i.fim),
    i.assinadoEvo === null ? 'não informado' : (i.assinadoEvo ? 'sim' : 'não'), br(i.aceiteEvo), i.fitily, i.obs]);
  return '﻿' + [cab, ...linhas].map(l => l.map(cel).join(';')).join('\r\n') + '\r\n';
}

module.exports = { cruzar, rodar, ultima, csv, LISTAS, SIT_FITILY, ARQ };
