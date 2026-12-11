'use strict';
/**
 * fitily-assinatura.js — contrato sem assinatura na loja que virou para o Fitily (FIT-07).
 *
 * No EVO o link de assinatura vinha pronto na leitura. No Fitily ele é GERADO por um
 * pedido que grava (POST /contracts/{id}/acceptance-link) e cada link novo CANCELA o
 * anterior. Por isso (decisão do dono, 09/12/2026):
 *   - contrato com assinatura "not_requested" (ninguém pediu ainda) → o robô gera o link;
 *   - link gerado PELO ROBÔ e ainda valendo → reaproveita (não gera outro);
 *   - "pending" com link que o robô não gerou (a recepção mandou) → não mexe: fica de fora;
 *   - contrato que já existia na 1ª leitura depois da virada (veio do EVO na migração; o
 *     Fitily mostra "not_requested" mesmo assinado no EVO) → fica de fora: só contrato novo
 *     recebe o lembrete. A linha de base fica em data/assinaturas-fitily-base.json.
 * Os links gerados ficam em data/assinaturas-links.json ({ contractId: { url, expiresAt, em } }).
 * Esta é, com a marcação da experimental (FIT-06), a única gravação no Fitily (FIT-01).
 */
const fs = require('fs');
const path = require('path');
const api = require('./fitily-api');
const { hojeSP, agora: agoraRelogio } = require('./relogio');
const { idDe } = require('./fitily-alunas');

const DATA = path.resolve(__dirname, '..', 'data');
const LINKS = path.join(DATA, 'assinaturas-links.json');
const BASE = path.join(DATA, 'assinaturas-fitily-base.json');
const MARGEM_MS = 6 * 3600e3; // link que vence em menos de 6 h não é reaproveitado

function lerBase() { try { const o = JSON.parse(fs.readFileSync(BASE, 'utf8')); return o && Array.isArray(o.contratos) ? o : null; } catch (_) { return null; } }
function lerLinks() { try { const o = JSON.parse(fs.readFileSync(LINKS, 'utf8')); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } }
function gravarLinks(o) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = LINKS + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2));
  fs.renameSync(tmp, LINKS);
}
function linkNosso(contractId, agora = agoraRelogio()) { // relógio do sistema (TST-07): em teste, o dia fixo
  const l = lerLinks()[contractId];
  return l && l.url && Date.parse(l.expiresAt || '') - agora > MARGEM_MS ? l : null;
}
const foiNosso = (contractId) => !!lerLinks()[contractId];

function valeHoje(c, hoje) {
  const ini = String(c.startDate || '').slice(0, 10), fim = String(c.endDate || '').slice(0, 10);
  return !!ini && ini <= hoje && (!fim || fim >= hoje) && !c.cancelledAt;
}

/** Contratos valendo hoje, de aluna ativa, sem assinatura: no formato do cache do EVO. */
async function pendentes({ opc = {}, hoje = hojeSP(), semBase = false } = {}) {
  const alunas = await api.alunas('all', opc);
  const ativas = alunas.filter(a => a.personStatus === 'ativa');
  const lista = [];
  for (const a of ativas) {
    for (const c of a.contracts || []) {
      const st = (c.acceptance && c.acceptance.status) || '';
      if (!valeHoje(c, hoje) || (st !== 'pending' && st !== 'not_requested')) continue;
      lista.push({ id: idDe(a), contrato: String(c.contractId), nome: String(a.name || '').replace(/\s+/g, ' ').trim(), plano: String(c.planName || '').trim(),
        link: '', inicio: String(c.startDate || '').slice(0, 10), telefone: String(a.phoneE164 || a.phone || '').replace(/\D/g, ''), aceite: st });
    }
  }
  if (!semBase && !lerBase()) { // 1ª leitura depois da virada (o ensaio não anota: semBase): anota os contratos que vieram do EVO
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(BASE, JSON.stringify({ em: new Date().toISOString(), contratos: lista.map(x => x.contrato) }, null, 2));
  }
  return { ativas: ativas.length, lista };
}

// Por que um contrato do Fitily fica de fora do lembrete ('' = pode receber).
function motivoFitily(x) {
  const base = lerBase();
  if (base && base.contratos.includes(String(x.contrato))) return 'contrato que já existia quando a loja passou para o Fitily (veio do EVO) — a recepção confere';
  if (x.aceite === 'pending' && !foiNosso(x.contrato)) return 'a recepção já mandou o link pelo Fitily (o robô não gera outro, cancelaria o dela)';
  return '';
}

// Link para mandar agora: o nosso ainda valendo, ou um novo (só se ninguém pediu ou se o
// último foi nosso). Gravação no Fitily: não repete em erro de rede (FIT-06).
async function linkParaEnviar(x, { opc = {} } = {}) {
  const nosso = linkNosso(x.contrato);
  if (nosso) return nosso.url;
  if (motivoFitily(x)) throw new Error(motivoFitily(x));
  const k = api.chave();
  if (!k) throw new Error('A chave do Fitily ainda não foi salva nesta unidade.');
  if (String(process.env.PAINEL_DEMO || '') === '1') throw new Error('Na demonstração o painel não fala com o Fitily.');
  const f = opc.fetchFn || fetch;
  const url = api.base() + '/v1/integrations/contracts/' + encodeURIComponent(x.contrato) + '/acceptance-link';
  const r = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + k, Accept: 'application/json', 'Content-Type': 'application/json' }, body: '{}' });
  let j = null; try { j = await r.json(); } catch (_) {}
  if (!r.ok || !j || !j.url) throw api.erroFitily(r.status, j, 'O Fitily não gerou o link de assinatura');
  const links = lerLinks();
  links[x.contrato] = { url: String(j.url), expiresAt: String(j.expiresAt || ''), em: new Date().toISOString(), aluna: x.id };
  gravarLinks(links);
  return String(j.url);
}

module.exports = { pendentes, motivoFitily, linkParaEnviar, lerLinks, lerBase, LINKS, BASE };
