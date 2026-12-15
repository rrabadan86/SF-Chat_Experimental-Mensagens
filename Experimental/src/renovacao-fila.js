/**
 * renovacao-fila.js — ALU-01: o aviso de renovação NÃO vai para quem já renovou
 * (contrato novo "na fila" do EVO, começando depois do atual).
 *
 * O segmento do EVO ("Vencimento de contrato semana atual") traz quem vence no mês,
 * renovada ou não. A fila vem da foto das ativas do EVO (run_ativas_foto.py, 05:25):
 * `f` (ativa com contrato na fila) ou `fq` (saída com contrato futuro) — a mesma
 * marca que o "Vence hoje" usa. Loja no Fitily não passa por aqui
 * (fitily-alunas.contratosVencendo já pula quem renovou).
 * Trancada também fica de fora (ENV-08), pela marca `t` da mesma foto.
 *
 * Sem foto de hoje ou de ontem não dá para saber quem renovou → não envia (ENV-02).
 */
const fs = require('fs');
const path = require('path');
const { hojeSP } = require('./relogio');

const ATIVAS = path.resolve(__dirname, '..', 'data', 'alunas-ativas-historico.json');

function lerFoto() { try { return JSON.parse(fs.readFileSync(ATIVAS, 'utf8')) || {}; } catch (_) { return {}; } }
function ontem(dia) { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
const br = (iso) => String(iso || '').split('-').reverse().join('/');

/**
 * clientes: [{ id (número do EVO), nome, ... }] → { avisar: [...], renovadas: [{ ...c, motivo }] }.
 * Lança erro (e o job não envia nada) se a foto das ativas não é de hoje nem de ontem.
 */
function separarRenovadas(clientes, { foto = null, hoje = hojeSP() } = {}) {
  const h = foto || lerFoto();
  const dia = (h.ultimo && h.ultimo.dia) || '';
  if (!dia || dia < ontem(hoje)) {
    throw new Error(`Foto das alunas ativas do EVO ${dia ? 'é de ' + br(dia) : 'não existe'} — sem ela não sei quem já renovou (contrato na fila). Não enviei nada; na Saúde, rode "Alunas ativas (leitura do EVO)" e depois a renovação de novo.`);
  }
  const pes = h.pessoas || {};
  const avisar = [], renovadas = [];
  for (const c of clientes || []) {
    const p = pes[String(c && c.id)];
    const fila = p && (p.f || p.fq);
    if (fila) renovadas.push({ ...c, motivo: `já renovou (contrato na fila: ${(Array.isArray(fila) && fila[0]) || 'novo contrato'})` });
    else if (p && p.t) renovadas.push({ ...c, motivo: 'trancada (ENV-08)' });
    else avisar.push(c);
  }
  return { avisar, renovadas, fotoDia: dia };
}

module.exports = { separarRenovadas };
