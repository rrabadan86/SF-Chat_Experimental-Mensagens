/**
 * fitily-origens-padrao.js — conferência da loja nova (NOV-03), na loja que já nasce no
 * Fitily: testa a chave (só lê a lista de origens, GET) e escolhe sozinho a origem de cada
 * canal pelo nome (fonte-gestao.preencherOrigensPadrao). Imprime uma linha FITILY_JSON=…
 * Uso: node src/fitily-origens-padrao.js   (de dentro de Experimental/)
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const fonte = require('./fonte-gestao');
const api = require('./fitily-api');

async function rodar({ apiFn = api, arq } = {}) {
  if (fonte.sistema(arq) !== 'fitily') return { ok: true, pulado: true };
  if (!apiFn.chave()) return { ok: false, erro: 'sem-chave' };
  let lista;
  try { lista = await apiFn.origens(); } catch (e) { return { ok: false, erro: String((e && e.status) || (e && e.message) || e).slice(0, 120) }; }
  const r = arq ? fonte.preencherOrigensPadrao(lista, arq) : fonte.preencherOrigensPadrao(lista);
  return { ok: true, total: lista.length, escolhidas: r.escolhidas, faltam: r.faltam };
}

if (require.main === module) rodar().then((r) => console.log('FITILY_JSON=' + JSON.stringify(r))).catch((e) => console.log('FITILY_JSON=' + JSON.stringify({ ok: false, erro: String(e && e.message || e).slice(0, 120) })));
module.exports = { rodar };
