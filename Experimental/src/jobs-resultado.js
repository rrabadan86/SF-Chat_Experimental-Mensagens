'use strict';
/**
 * jobs-resultado.js — o que cada envio automático FEZ em cada dia (PAI-16, pedido do dono
 * em 14/12/2026): o Log de envios só mostrava mensagens que saíram, e o job que rodou sem
 * ter o que mandar (ninguém ausente, sem experimental…) não aparecia em lugar nenhum.
 *
 * O scheduler chama `iniciar(nome)` quando o job pega a vez e `.fim(erro)` quando termina.
 * Enquanto roda, as linhas do registro do job que dizem por que não há o que mandar
 * ("Nada a enviar", "Sem experimental para o período"…) viram o motivo. Fica em
 * data/jobs-resultados.json (últimos 14 dias), só com nome do job, horários, quantas
 * mensagens saíram e o motivo — sem nome nem telefone de ninguém.
 */
const fs = require('fs');
const path = require('path');

const ARQ = path.resolve(__dirname, '..', 'data', 'jobs-resultados.json');
const DIAS_GUARDADOS = 14;
// linhas que explicam "não havia o que mandar"
const RE_MOTIVO = /nada a enviar|nada para enviar|sem experimental|nenhum[a]? .*(ausente|aniversari|aula|contrato|pendente|para )|📭|\b0 para conferir|fila vazia|ningu[eé]m (para|a )|sem aniversariante/i;

const hojeSP = () => require('./relogio').hojeSP();

function ler(arq = ARQ) { try { const o = JSON.parse(fs.readFileSync(arq, 'utf8')); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } }
function gravar(o, arq = ARQ) {
  try {
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    const tmp = arq + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o));
    fs.renameSync(tmp, arq);
  } catch (_) { /* registrar nunca derruba um job */ }
}

function limparMotivo(t) {
  return String(t || '').replace(/[║╔╗╚╝═╠╣]/g, '').replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Anota uma execução terminada. */
function registrar({ nome, ini, fim, enviados = 0, erro = '', motivo = '' }, { arq = ARQ, dia = hojeSP() } = {}) {
  if (!nome) return;
  const o = ler(arq);
  const d = (o[dia] = o[dia] || {});
  const r = (d[nome] = d[nome] || { vezes: 0, enviados: 0 });
  r.vezes += 1;
  r.enviados += Math.max(0, Number(enviados) || 0);
  r.ultimo = { ini, fim, enviados: Math.max(0, Number(enviados) || 0), erro: String(erro || '').slice(0, 200), motivo: limparMotivo(motivo) };
  for (const k of Object.keys(o).sort().slice(0, -DIAS_GUARDADOS)) delete o[k];
  gravar(o, arq);
}

/** Começa a acompanhar um job: devolve { fim(erro) }. */
function iniciar(nome, { atividade = require('./atividade'), arq = ARQ } = {}) {
  const ini = Date.now();
  let env0 = 0; try { env0 = atividade.enviosOk(); } catch (_) {}
  let motivo = '';
  const orig = console.log;
  const espiao = function (...a) {
    try { const t = a.map(x => (typeof x === 'string' ? x : '')).join(' '); if (RE_MOTIVO.test(t)) motivo = t; } catch (_) {}
    return orig.apply(console, a);
  };
  console.log = espiao;
  let fechado = false;
  return {
    fim(erro) {
      if (fechado) return;
      fechado = true;
      if (console.log === espiao) console.log = orig;
      let env = 0; try { env = atividade.enviosOk() - env0; } catch (_) {}
      registrar({ nome, ini, fim: Date.now(), enviados: env, erro: erro ? ((erro && erro.message) || String(erro)) : '', motivo: env > 0 ? '' : motivo }, { arq });
    },
  };
}

// Nome interno do job → o nome que a equipe vê no painel
const NOMES = {
  'Job Manhã (hoje)': 'Confirmação — aula de hoje', 'Manhã (hoje)': 'Confirmação — aula de hoje',
  'Job Tarde (amanhã)': 'Confirmação — aula de amanhã', 'Tarde (amanhã)': 'Confirmação — aula de amanhã',
  'Confirmação Aula Experimental': 'Confirmação do agendamento (formulário, SoFIA, Express)',
  'Faltas Manhã': 'Faltou (manhã)', 'Faltas Tarde/Noite': 'Faltou (tarde/noite)',
  'Follow-up Manhã': 'Follow-up pós-aula (manhã)', 'Follow-up Tarde': 'Follow-up pós-aula (tarde)',
  'Aniversariantes': 'Aniversário (nos grupos)', 'Aniversário ex-alunas': 'Aniversário — ex-alunas',
  'Ausentes 10 dias': 'Ausentes há mais de 10 dias (grupo)', 'Inadimplentes': 'Cobrança',
  'Renovação de contratos': 'Renovação (vence em breve)',
};
const nomeAmigavel = (n) => NOMES[String(n).replace(/\s*\[manual\]$/, '')] || String(n).replace(/^Job /, '');

/** Lista do dia para a tela: [{ nome, vezes, enviados, ultimo }] na ordem do último horário. */
function doDia(dia = hojeSP(), arq = ARQ) {
  const d = ler(arq)[dia] || {};
  return Object.entries(d).map(([nome, r]) => ({ nome: nomeAmigavel(nome) + (/\[manual\]$/.test(nome) ? ' (rodado à mão)' : ''), ...r })).sort((a, b) => ((b.ultimo && b.ultimo.ini) || 0) - ((a.ultimo && a.ultimo.ini) || 0));
}

module.exports = { iniciar, registrar, doDia, ler, limparMotivo, nomeAmigavel, RE_MOTIVO, ARQ };
