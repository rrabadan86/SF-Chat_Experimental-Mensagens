/**
 * fitily-scraper.js — o "leitor" das experimentais e do dia vindo do Fitily, com os
 * MESMOS métodos e o MESMO formato do EvoScraper (evo-scraper.js). Assim a confirmação,
 * o follow-up, as faltas, o histórico, o comparecimento, o resumo do dia e o Circuito
 * continuam iguais: só a leitura muda (FIT-07).
 *
 * Quem escolhe entre EVO e Fitily é fonte-robo.novoLeitor() (pela fonte-gestao, FIT-02).
 * Só lê (FIT-01). Datas de entrada no formato do EVO: DD/MM/AAAA.
 */
const config = require('./config');
const fitily = require('./fitily-api');
const { hojeSP } = require('./relogio');

const STATUS = { booked: 'Agendado', attended: 'Presença', no_show: 'Falta', cancelled: 'Cancelado' };
const TIPO_CIRCUITO = 'CIRCUITO';

function isoDeBr(br) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(br || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : (/^\d{4}-\d{2}-\d{2}$/.test(String(br || '')) ? String(br) : '');
}
function brDeIso(iso) { const [a, m, d] = String(iso || '').slice(0, 10).split('-'); return a && m && d ? `${d}/${m}/${a}` : ''; }
function somarDias(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function minutos(t) { const [h, m] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); }
function naFaixa(t, min, max) { if (!t) return false; const x = minutos(t); return x >= minutos(min) && x <= minutos(max); }
// Telefone como o EVO entregava para o envio: só dígitos; sem número, 'N/A'.
function tel(p) { const d = String((p && (p.phoneE164 || p.phone)) || '').replace(/\D/g, ''); return d || 'N/A'; }
// Data/hora do Fitily (ISO em UTC) → dia em Brasília.
function diaSP(isoHora) { try { return new Date(isoHora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); } catch (_) { return ''; } }

// Uma experimental do Fitily no formato do extractClassList (+ phone do enrichWithPhones).
function linhaExperimental(t) {
  const p = t.person || {};
  const contrato = (t.converted && t.converted.planName) || '';
  return {
    id: String(t.bookingId || ''),
    name: String(p.name || '').trim(),
    activity: t.classTypeName || t.classTypeCode || '',
    time: String(t.startTime || '').slice(0, 5),
    professor: t.instructorName || '',
    date: brDeIso(t.date),
    status: STATUS[t.status] || String(t.status || ''),
    virouAluna: !!t.converted,
    contrato,
    phone: tel(p),
    fitilyStatus: t.status,
    personId: String(p.id || ''),
    parq: p.parq !== undefined ? p.parq : t.parq, // FIT-10 (signed | pending)
  };
}

class FitilyScraper {
  constructor(opc = {}) {
    this.ehFitily = true;
    this.page = null;          // não há navegador
    this._data = null;         // dia escolhido (ISO), como o changeDateFilter do EVO
    this._opc = opc;           // { fetchFn } nos testes
  }
  async init() {}
  async login() {}
  async close() {}
  async sleep() {}
  async navigateToExperimental() { this._data = null; }
  async changeDateFilter(dataBr) { this._data = isoDeBr(dataBr) || null; }
  async dismissSurveyModal() {}

  hojeIso() { return hojeSP(); }

  async _experimentais(iso) {
    const itens = await fitily.experimentais(iso, iso, this._opc);
    return itens.filter(t => t && t.date === iso).map(linhaExperimental).filter(c => c.name)
      .sort((a, b) => a.time.localeCompare(b.time));
  }
  async extractClassList() { return this._experimentais(this._data || this.hojeIso()); }
  async enrichWithPhones(classes) { return (classes || []).map(c => ({ ...c, phone: c.phone || 'N/A' })); }

  // Confirmação: hoje a partir das 12h / amanhã até 11:30 (config.filters), só "Agendado".
  async getTodayAfternoonClasses() {
    const f = config.filters.morning;
    return (await this._experimentais(this.hojeIso())).filter(c => c.fitilyStatus === 'booked' && naFaixa(c.time, f.minTime, f.maxTime));
  }
  async getTomorrowMorningClasses() {
    const f = config.filters.afternoon;
    return (await this._experimentais(somarDias(this.hojeIso(), 1))).filter(c => c.fitilyStatus === 'booked' && naFaixa(c.time, f.minTime, f.maxTime));
  }
  _periodo(lista, filtro) {
    if (filtro === 'morning') return lista.filter(c => naFaixa(c.time, '00:00', '11:59'));
    if (filtro === 'afternoon') return lista.filter(c => naFaixa(c.time, '12:00', '23:59'));
    return lista;
  }
  // Follow-up: presentes de ontem (ou do dia pedido).
  async getYesterdayPresenceClasses(filtro = 'all', dataOverride = null) {
    const iso = isoDeBr(dataOverride) || somarDias(this.hojeIso(), -1);
    const todas = await this._experimentais(iso);
    try { require('./experimentais-hist').registrarDia(brDeIso(iso), todas); } catch (_) {}
    return this._periodo(todas.filter(c => c.fitilyStatus === 'attended'), filtro);
  }
  // Faltas de hoje.
  async getTodayNoShowClasses(filtro = 'all') {
    const iso = this.hojeIso();
    const todas = await this._experimentais(iso);
    try { require('./experimentais-hist').registrarDia(brDeIso(iso), todas); } catch (_) {}
    return this._periodo(todas.filter(c => c.fitilyStatus === 'no_show'), filtro);
  }
  async getAgendadasNaData(dataBr) {
    return (await this._experimentais(isoDeBr(dataBr))).filter(c => c.fitilyStatus === 'booked').map(c => ({ name: c.name, time: c.time }));
  }

  // Resumo do dia (resumo-dia.js): reposições, contratos fechados, rescisões, trancadas.
  async _resumo(iso) {
    if (!this._resumoCache || this._resumoCache.iso !== iso) this._resumoCache = { iso, j: await fitily.resumoDia(iso, this._opc) };
    return this._resumoCache.j || {};
  }
  async getReposicoesGrade(dataBr) {
    const j = await this._resumo(isoDeBr(dataBr));
    return (j.reposicoes || []).map(r => ({ nome: r.studentName, horario: String(r.startTime || '').slice(0, 5), status: '' }));
  }
  async getContratosDoDia(dataBr) {
    const j = await this._resumo(isoDeBr(dataBr));
    return (j.contractsClosed || []).map(c => ({ nome: c.studentName, contrato: c.planName || '' }));
  }
  async getRescisoesDoDia(dataBr) {
    const j = await this._resumo(isoDeBr(dataBr));
    return (j.contractsCancelled || []).map(c => ({ nome: c.studentName, contrato: c.planName || '' }));
  }
  // Trancadas com trancamento valendo no dia (ou que acabou há até `dias` dias), no formato
  // do suspensoes.coletarTrancamentos: { nome, nomeNorm, fim:'DD/MM/AAAA', motivo, status }.
  async coletarTrancamentos(dias = 0) {
    const hoje = this.hojeIso();
    const corte = somarDias(hoje, -Math.max(0, dias));
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const out = [];
    for (const a of await fitily.alunas('all', this._opc)) {
      for (const s of a.suspensions || []) {
        const ini = String(s.startDate || '').slice(0, 10), fim = String(s.endDate || '').slice(0, 10);
        if (!ini || ini > hoje || (fim && fim < corte)) continue;
        out.push({ nome: a.name, nomeNorm: norm(a.name), fim: brDeIso(fim), motivo: s.kind || s.reason || '', status: fim && fim < hoje ? 'Encerrado' : 'Ativo' });
      }
    }
    return out;
  }

  // Circuito de sábado (enviar-circuito.js): { gradeOk, gradeVazia, temCircuito, professora, horario, debug }.
  async circuitoNoDia(iso) {
    const aulas = (await fitily.aulas(iso, iso, this._opc)).filter(a => a.date === iso);
    const c = aulas.filter(a => String(a.classTypeCode || '').toUpperCase() === TIPO_CIRCUITO)
      .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))[0];
    return { gradeOk: true, gradeVazia: aulas.length === 0, temCircuito: !!c,
      professora: (c && c.instructorName) || null, horario: c ? String(c.startTime).slice(0, 5) : null, debug: { fonte: 'fitily', aulas: aulas.length } };
  }
}

module.exports = { FitilyScraper, linhaExperimental, isoDeBr, brDeIso, somarDias, STATUS };
