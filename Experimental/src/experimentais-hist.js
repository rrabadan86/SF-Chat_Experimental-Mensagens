/**
 * experimentais-hist.js — HISTÓRICO das aulas experimentais lidas no EVO.
 *
 * A agenda de experimentais do EVO traz, em cada linha: aluna, dia/horário,
 * PROFESSORA, status (presença/falta…) e o "Nome do contrato" (preenchido quando
 * a experimental virou aluna). Vários jobs já liam essa tabela e descartavam;
 * aqui guardamos, para a tela Indicadores → Professoras (conversão por professora).
 *
 * data/experimentais-historico.json:
 *   { aulas: { "<dia>|<hora>|<id ou nome>": { dia, hora, prof, nome, id, status, contrato, visto } },
 *     lidos: { "<dia>": ms }, status: { estado, inicio, fim, msg, dias, aulas },
 *     cfg: { desde: "YYYY-MM-DD" } }   ← até onde buscar para trás (escolhido no painel)
 *
 * Ler um dia SUBSTITUI o que havia dele (status e contrato mudam com o tempo).
 * Se a leitura volta vazia, mantém o que já havia (pode ter sido lentidão do EVO).
 */
const fs = require('fs');
const path = require('path');

const ARQ = path.resolve(__dirname, '..', 'data', 'experimentais-historico.json');

function ler() {
  try {
    const o = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
    const aulas = (o && o.aulas) || {};
    // Limpa também o que já foi gravado antes do filtro (ex.: "Valor Elevado").
    for (const k in aulas) { const a = aulas[k]; if (a && a.prof) a.prof = limparProf(a); }
    return { aulas, lidos: (o && o.lidos) || {}, status: (o && o.status) || {}, cfg: (o && o.cfg) || {} };
  } catch (_) { return { aulas: {}, lidos: {}, status: {}, cfg: {} }; }
}
function gravar(h) {
  const dir = path.dirname(ARQ);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = ARQ + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(h), 'utf8');
  fs.renameSync(tmp, ARQ);
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
// "DD/MM/YYYY" → "YYYY-MM-DD"
function diaIso(dataBR) {
  const m = String(dataBR || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

// Classifica o status do EVO: 'veio' | 'faltou' | 'cancelada' | 'agendada'.
function situacao(status) {
  const s = norm(status);
  if (s.includes('presen') || s.includes('realizad')) return 'veio';
  if (s.includes('falta') || s.includes('justificad') || s.includes('ausent')) return 'faltou';
  if (s.includes('cancel')) return 'cancelada';
  return 'agendada';
}

// A coluna da professora é achada por exclusão (scraper): quando a experimental
// está SEM professora no EVO, vem o texto da coluna seguinte — status, contrato,
// o serviço ("Aula Experimental") ou o motivo/observação ("Valor Elevado", "Não
// responde"…). Isso não é professora: descarta (a aula fica "sem professora").
// Palavras INTEIRAS que não aparecem em nome de pessoa (comparação sem acento).
const NAO_E_PROFESSORA = new Set(('presenca falta faltou ausente justificada justificado confirmado confirmada cancelado cancelada '
  + 'pendente agendado agendada realizado realizada aula aulas experimental valor elevado caro preco responde respondeu retorno '
  + 'interesse desistiu desistencia horario distancia financeiro viagem saude mudou motivo ligar whatsapp mensagem contato '
  + 'recepcao nao sem outro outros plano contrato servico reposicao avulsa free fixo').split(' '));
function limparProf(a) {
  const p = String((a && (a.professor != null ? a.professor : a.prof)) || '').replace(/\s+/g, ' ').trim();
  if (!p) return '';
  const n = norm(p);
  if (n.split(/[^a-z0-9]+/).some(w => NAO_E_PROFESSORA.has(w))) return '';
  if (a.contrato && n === norm(a.contrato)) return '';
  if (/[0-9@/:]/.test(p)) return ''; // nome de pessoa não tem número, e-mail, data ou hora
  return p;
}

// Entre as células candidatas (a da coluna "Professor" vem primeiro), a primeira que
// parece nome de pessoa (limparProf). Sem candidatas, limpa o campo professor.
function escolherProf(a) {
  const cands = Array.isArray(a && a.profCand) && a.profCand.length ? a.profCand : [a && a.professor];
  for (const c of cands) { const p = limparProf({ professor: c, contrato: a && a.contrato }); if (p && p !== String((a && a.status) || '').trim()) return p; }
  return '';
}

/** Grava as aulas lidas de UM dia (dataBR = DD/MM/YYYY). Devolve quantas gravou. */
function registrarDia(dataBR, aulas) {
  const dia = diaIso(dataBR);
  if (!dia) return 0;
  const lista = (Array.isArray(aulas) ? aulas : []).filter(a => a && a.name);
  const h = ler();
  // Dia de hoje em diante que veio vazio = as experimentais foram desmarcadas:
  // tira as que estavam gravadas (num dia passado, vazio pode ser falha de leitura).
  const hojeIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  if (!lista.length && dia >= hojeIso) for (const k of Object.keys(h.aulas)) if (h.aulas[k].dia === dia) delete h.aulas[k];
  if (lista.length) {
    for (const k of Object.keys(h.aulas)) if (h.aulas[k].dia === dia) delete h.aulas[k];
    for (const a of lista) {
      const hora = String(a.time || '').trim();
      const id = String(a.id || '').trim();
      const k = `${dia}|${hora}|${id || norm(a.name)}`;
      h.aulas[k] = { dia, hora, prof: limparProf(a), nome: String(a.name).trim(), id, status: String(a.status || '').trim(), contrato: String(a.contrato || '').trim(), visto: Date.now() };
    }
  }
  h.lidos[dia] = Date.now();
  gravar(h);
  return lista.length;
}

function setStatus(st) {
  const h = ler();
  h.status = Object.assign({}, h.status, st);
  gravar(h);
}

// ── Quais dias ler no EVO ────────────────────────────────────────────────────
// Toda vez: os últimos 30 dias (presença e contrato mudam depois da aula). Mais um
// lote dos dias ANTIGOS ainda não lidos, até a data de início (padrão: 90 dias atrás;
// o painel pode escolher outra, ex.: 01/01 para o ano todo). Domingo não tem aula.
const JANELA = 30;
const FRENTE = 7; // dias à frente lidos toda noite (aulas já marcadas)
const HISTORICO_PADRAO = 90;
function dataBR(d) { return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; }
function diasAtras(n) { const d = new Date(); d.setDate(d.getDate() - n); return d; }
function limiteDias(h) {
  const desde = (h || ler()).cfg.desde;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde || '')) return HISTORICO_PADRAO;
  const hoje = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T12:00:00');
  const dias = Math.floor((hoje - new Date(desde + 'T12:00:00')) / 86400000) + 1;
  return Math.max(JANELA, Math.min(dias, 1500));
}
// Dias antigos (fora dos 30 recentes) que ainda faltam ler até a data de início.
function antigosPendentes(h) {
  h = h || ler();
  const out = [];
  for (let i = JANELA, lim = limiteDias(h); i < lim; i++) {
    const d = diasAtras(i);
    if (d.getDay() !== 0 && !h.lidos[diaIso(dataBR(d))]) out.push(dataBR(d));
  }
  return out;
}
function datasParaLer(extras) {
  const out = [];
  // Os próximos dias também: o Funil mostra a aula já marcada (dia, hora e
  // professora) de quem agendou para a semana que vem.
  for (let i = FRENTE; i >= 1; i--) { const d = diasAtras(-i); if (d.getDay() !== 0) out.push(dataBR(d)); }
  for (let i = 0; i < JANELA; i++) { const d = diasAtras(i); if (d.getDay() !== 0) out.push(dataBR(d)); }
  return out.concat(antigosPendentes().slice(0, Math.max(0, extras | 0)));
}
function definirDesde(dia) {
  const h = ler();
  h.cfg = Object.assign({}, h.cfg, { desde: /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : '' });
  gravar(h);
}

// ── Achar a experimental de uma pessoa (pelo nome) ──────────────────────────
// O CRM e o EVO nem sempre têm o nome igual (o do WhatsApp pode vir sem o meio).
// Casa pelo nome inteiro; se não achar, pelo 1º + último nome.
function chavesNome(nome) {
  const n = norm(nome).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return [];
  const p = n.split(' ');
  return p.length > 1 ? [n, p[0] + ' ' + p[p.length - 1]] : [n];
}
function indicePorNome(h) {
  const idx = new Map();
  const todas = [];
  for (const a of Object.values((h || ler()).aulas)) {
    if (situacao(a.status) === 'cancelada') continue;
    todas.push(a);
    chavesNome(a.nome).forEach((k, i) => {
      const kk = (i ? '~' : '=') + k;
      (idx.get(kk) || idx.set(kk, []).get(kk)).push(a);
    });
  }
  idx.todas = todas; // para a busca por nome "contido" (abaixo)
  return idx;
}
// Palavras do nome sem as ligações (de, da, dos…), para comparar nomes parciais.
const LIGA = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
function palavrasNome(nome) {
  return norm(nome).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !LIGA.has(w));
}
// A aula experimental da pessoa. Com `desdeDia` (YYYY-MM-DD, o dia em que agendou):
// a 1ª entre 3 dias antes e 60 dias depois dele — nunca uma aula de outra época
// (ex.: a experimental do ano anterior de quem agendou de novo). Sem `desdeDia`:
// a mais recente. null se não achar.
// `quando` (opcional, { dia, hora }): o dia/hora que ela marcou, quando foi gravado
// no agendamento — desempata e permite casar nomes que o CRM tem mais curto.
function acharAula(idx, nome, desdeDia, quando) {
  const de = desdeDia ? somaDias(desdeDia, -3) : '', ate = desdeDia ? somaDias(desdeDia, 60) : '';
  const naJanela = (a) => !desdeDia || (a.dia >= de && a.dia <= ate);
  const escolher = (lista) => {
    const ord = lista.slice().sort((a, b) => (a.dia + a.hora).localeCompare(b.dia + b.hora));
    if (quando && quando.dia) {
      const mesma = ord.find(a => a.dia === quando.dia && (!quando.hora || !a.hora || a.hora.slice(0, 5) === quando.hora));
      if (mesma) return mesma;
    }
    if (!desdeDia) return ord[ord.length - 1];
    return ord.find(naJanela) || null;
  };
  // 1) Pelo nome inteiro; 2) pelo 1º + último nome (só se for UMA pessoa).
  const ks = chavesNome(nome);
  let lista = ks.length ? idx.get('=' + ks[0]) : null;
  if (!lista && ks[1]) lista = idx.get('~' + ks[1]) || idx.get('=' + ks[1]);
  if (!lista && ks.length === 1) lista = idx.get('~' + ks[0]);
  if (lista && lista.length && !(new Set(lista.map(a => norm(a.nome))).size > 1 && !idx.get('=' + ks[0]))) {
    const r = escolher(lista);
    if (r) return r;
  }
  // 3) Nome do CRM CONTIDO no do EVO: mesmo 1º nome e todos os outros nomes
  // presentes (ex.: "Luciana Carvalho" ⊂ "Luciana Cristina de Carvalho Ávila").
  // Só na janela do agendamento e só se for UMA pessoa.
  const pw = palavrasNome(nome);
  if (!pw.length || !Array.isArray(idx.todas)) return null;
  const contem = (a) => { const ew = palavrasNome(a.nome); return ew[0] === pw[0] && pw.every(w => ew.includes(w)); };
  let cands = idx.todas.filter(a => naJanela(a) && (pw.length > 1 ? contem(a) : false));
  // Só o 1º nome no CRM (ex.: "Luciana"): vale apenas no dia e hora exatos que ela marcou.
  if (!cands.length && quando && quando.dia) {
    cands = idx.todas.filter(a => a.dia === quando.dia && (!quando.hora || !a.hora || a.hora.slice(0, 5) === quando.hora) && palavrasNome(a.nome)[0] === pw[0]);
  }
  if (!cands.length || new Set(cands.map(a => norm(a.nome))).size > 1) return null;
  return escolher(cands);
}
function somaDias(dia, n) {
  const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

module.exports = { escolherProf, ARQ, limparProf, ler, registrarDia, setStatus, situacao, diaIso, norm, datasParaLer, antigosPendentes, definirDesde, limiteDias, HISTORICO_PADRAO, indicePorNome, acharAula, chavesNome };
