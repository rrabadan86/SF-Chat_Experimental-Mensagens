// SOF-13: quem já fez aula experimental (etiqueta do painel) — a SoFIA não volta a
// perguntar da aula antiga e convida para uma "aula para relembrar" (gratuita).
// A instrução fica no TypeScript (contextoHistorico em ChatBot/sofia.ts): conferida pelo texto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const RAIZ = path.resolve(__dirname, '..', '..', '..');

function blocoFezExp() {
  const sofia = fs.readFileSync(path.join(RAIZ, 'ChatBot', 'sofia.ts'), 'utf8');
  const ini = sofia.indexOf('if (h === "fezexp") return `');
  assert.ok(ini > 0, 'contextoHistorico tem o bloco de quem já fez experimental');
  return sofia.slice(ini, sofia.indexOf('`;', ini));
}

test('SOF-13 já fez experimental: não pergunta da aula antiga, convida para a aula para relembrar (gratuita) e vai direto se ela quer marcar', () => {
  const b = blocoFezExp();
  assert.match(b, /NUNCA pergunte como foi \/ o que ela achou da aula experimental/);
  assert.doesNotMatch(b, /Pergunte com leveza o que ela achou/, 'a instrução antiga não pode voltar');
  assert.match(b, /\*aula para relembrar\* é \*gratuita\*/);
  assert.match(b, /Chame sempre de "aula para relembrar"/);
  assert.match(b, /JÁ disse que quer marcar[^\n]*DIRETO ao agendamento na mesma mensagem/);
  assert.match(b, /numa mensagem só \(sem "tudo bem com você\?" em balão separado\)/);
  // o painel descreve o mesmo comportamento
  const painel = fs.readFileSync(path.join(RAIZ, 'Experimental', 'src', 'painel-sofia.js'), 'utf8');
  assert.match(painel, /<b>Já fez experimental:<\/b> não volta a perguntar da aula antiga; convida para uma <b>aula para relembrar<\/b> \(gratuita\)/);
});

// SOF-14: 1ª resposta de conversa nova com lead → abertura (cumprimento do período +
// "tudo bem com você?" + apresentação) mesmo que ela já peça para agendar. Bueno,
// 02/12/2026 (23:13): "Gostaria de agendar uma aula gratuita!" e a SoFIA foi direto à grade.
function funcoesAbertura() {
  const ts = fs.readFileSync(path.join(RAIZ, 'ChatBot', 'sofia.ts'), 'utf8');
  const ini = ts.indexOf('export function cumprimentoDoPeriodo');
  const fim = ts.indexOf('function contextoData(', ini);
  assert.ok(ini > 0 && fim > ini, 'sofia.ts tem cumprimentoDoPeriodo e lembreteAbertura');
  const js = ts.slice(ini, fim).replace(/export /g, '').replace(/\): \{ hora: string; cumprimento: string \} \{/, ') {').replace(/\): string \{/, ') {');
  return { ts, f: new Function(js + '; return { cumprimentoDoPeriodo, lembreteAbertura };')() };
}

test('SOF-14 conversa nova: cumprimento do período (horário de Brasília) e abertura antes do agendamento', () => {
  const { ts, f } = funcoesAbertura();
  const em = (iso) => f.cumprimentoDoPeriodo(new Date(iso)).cumprimento;
  assert.strictEqual(em('2026-12-03T02:13:00Z'), 'Boa noite', '23:13 em Brasília');
  assert.strictEqual(em('2026-12-03T11:00:00Z'), 'Bom dia', '08:00');
  assert.strictEqual(em('2026-12-03T15:30:00Z'), 'Boa tarde', '12:30');
  assert.strictEqual(em('2026-12-03T21:00:00Z'), 'Boa noite', '18:00');
  const l = f.lembreteAbertura(new Date('2026-12-03T02:13:00Z'));
  assert.match(l, /agora são 23:13/);
  assert.match(l, /"Boa noite! 😊 Tudo bem com você\?"/);
  assert.match(l, /mesmo que ela já peça para agendar/);
  assert.match(l, /Mensagem dela agora: $/);
  // só na 1ª resposta de conversa nova, sem contexto de aluna/ex-aluna/campanha
  assert.match(ts, /const abertura = \(!conversa\.sessionId && !ctxAluna && !ctxHist && !pendente\) \? lembreteAbertura\(\) : "";/);
  assert.match(ts, /const entradaDaVez = pendente \+ abertura \+ mensagem;/);
  // fora do prompt (a hora muda a cada minuto e quebraria o cache do prompt)
  const cd = ts.slice(ts.indexOf('function contextoData('), ts.indexOf('function recepcaoAtendendo('));
  assert.doesNotMatch(cd, /cumprimentoDoPeriodo|toLocaleTimeString/);
});
