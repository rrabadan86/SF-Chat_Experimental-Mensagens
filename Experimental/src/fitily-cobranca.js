'use strict';
/**
 * Cobrança na loja que virou para o Fitily (FIT-07). Só lê (/charges, FIT-01).
 *
 * Devolve a lista no mesmo formato da leitura do EVO (inadimplentes.js), para o
 * `enfileirar` não mudar. O Fitily não gera link de boleto pela integração, então
 * toda pendência vai como "saldo devedor" (mensagem `cobranca_saldo`, sem link):
 *   - parcela não paga vencida há `diasMin`+ dias (COB-02), uma linha por pessoa,
 *     com a soma das parcelas vencidas e a data da mais antiga;
 *   - o aviso "boleto vence hoje" precisa do link do boleto: na loja Fitily não sai.
 * O bloqueio do app (COB-03) também não roda aqui: mexe no login do app do EVO.
 */
const fitilyApi = require('./fitily-api');

// Cobrança pelo robô na loja Fitily: DESLIGADA. A baixa dos pagamentos no Fitily é manual,
// então parcela paga pode aparecer como "não paga" e o robô cobraria quem já pagou.
// (decisão do dono, 09/12/2026 — ele decide depois como ligar)
const LIGADA = false;
const { idDe } = require('./fitily-alunas');

const soDig = (s) => String(s || '').replace(/\D/g, '');
function hojeIso() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
function diasEntre(deIso, ateIso) {
  const [a, b] = [deIso, ateIso].map(s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; });
  return (a == null || b == null) ? null : Math.round((b - a) / 86400000);
}
const brDeIso = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };

// Parte pura (testável): parcelas do Fitily → lista de inadimplentes.
function inadimplentesDe(cobrancas, { diasMin, hoje = hojeIso() } = {}) {
  const porPessoa = new Map();
  for (const c of cobrancas || []) {
    if (!c || c.status === 'paid' || c.paidAt) continue;
    const atraso = diasEntre(c.dueDate, hoje);
    if (atraso == null || atraso < diasMin) continue;
    const p = c.person || {};
    const id = idDe(p);
    if (!id) continue;
    const cel = soDig(p.phoneE164 || p.phone);
    const atual = porPessoa.get(id) || { idCliente: id, nome: String(p.name || '').trim(), celular: cel, tipo: 'saldo', vencimento: c.dueDate, valor: 0, link: '' };
    atual.valor += (Number(c.amountCents) || 0) / 100;
    if (String(c.dueDate) < String(atual.vencimento)) atual.vencimento = c.dueDate;
    if (!atual.celular && cel) atual.celular = cel;
    porPessoa.set(id, atual);
  }
  return [...porPessoa.values()].map(r => ({
    ...r,
    vencimento: String(r.vencimento).slice(0, 10),
    vencimentoFmt: brDeIso(r.vencimento),
    diasAtraso: diasEntre(r.vencimento, hoje),
    valor: Math.round(r.valor * 100) / 100,
  })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

// Lê as parcelas dos últimos `janelaDias` (padrão 1 ano) até hoje.
async function lerInadimplentes({ diasMin, janelaDias = 365, opc, hoje = hojeIso() } = {}) {
  const de = new Date(Date.parse(hoje + 'T12:00:00Z') - janelaDias * 86400000).toISOString().slice(0, 10);
  const itens = await fitilyApi.cobrancas(de, hoje, opc);
  return inadimplentesDe(itens, { diasMin, hoje });
}

module.exports = { LIGADA, lerInadimplentes, inadimplentesDe };
