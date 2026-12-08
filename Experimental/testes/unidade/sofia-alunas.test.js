// SOF-17: a SoFIA não mexe na conta da aluna contratada — avisa a recepção e manda o
// link do WhatsApp da recepção (ferramenta chamar_recepcao em ChatBot/sofia.ts).
// Conferido pelo texto do código e dos prompts padrão (o que a IA responde só se vê na conversa).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const RAIZ = path.resolve(__dirname, '..', '..', '..');
const ler = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const RETIRADAS = ['consultar_agenda_aluna', 'consultar_contrato_aluna', 'turmas_do_dia', 'remarcar_aula'];

function linkRecepcaoDe() {
  const ts = ler('ChatBot', 'sofia.ts');
  const ini = ts.indexOf('export function linkRecepcaoDe');
  const fim = ts.indexOf('\n}\n', ini);
  assert.ok(ini > 0 && fim > ini, 'sofia.ts tem linkRecepcaoDe');
  const js = ts.slice(ini, fim + 2).replace('export ', '').replace(/\(prompt: string, recepcaoNumero: string\): string/, '(prompt, recepcaoNumero)');
  return new Function(js + '; return linkRecepcaoDe;')();
}

test('SOF-17 aluna: a SoFIA não tem mais as ferramentas que mexem na conta da aluna, e tem chamar_recepcao', () => {
  const ts = ler('ChatBot', 'sofia.ts');
  for (const n of RETIRADAS) assert.ok(!ts.includes(n), `sofia.ts não pode citar ${n}`);
  assert.ok(!ts.includes('/api/aluna/'), 'nenhuma chamada às rotas /api/aluna/*');
  assert.match(ts, /"mcp__slimfit__chamar_recepcao"/, 'chamar_recepcao liberada para a IA');
  assert.match(ts, /tools: \[enviarMidia, verificarDisponibilidade, consultarVaga, solicitarAgendamento,\s*chamarRecepcao,/);
  assert.match(ts, /simStub\(chamarRecepcao,/, 'no simulador a recepção não é avisada de verdade');
  // um aviso por conversa
  assert.match(ts, /let avisada = !!conv\?\.avisouRecepcao;/);
  assert.match(ts, /conv\.avisouRecepcao = true/);
  // o contexto de aluna manda usar a recepção, acima do prompt antigo das lojas
  const ctx = ts.slice(ts.indexOf('function contextoAluna('), ts.indexOf('function contextoData('));
  assert.match(ctx, /NÃO consulta nem altera nada da aluna/);
  assert.match(ctx, /vale ACIMA da seção ALUNAS CONTRATADAS/);
  assert.match(ctx, /chame chamar_recepcao/);
});

test('SOF-17 aluna: o link vai para o WhatsApp da recepção do prompt; sem ele, o número do painel', () => {
  const f = linkRecepcaoDe();
  const prompt = 'fale com a secretária https://api.whatsapp.com/send?phone=556285508065 que ela finaliza';
  assert.strictEqual(f(prompt, '62999998888'), 'https://api.whatsapp.com/send?phone=556285508065');
  assert.strictEqual(f('chame em wa.me/5561988887777', ''), 'https://api.whatsapp.com/send?phone=5561988887777');
  // placeholder não preenchido no prompt → usa o número do painel (com 55)
  assert.strictEqual(f('https://api.whatsapp.com/send?phone=[WHATSAPP_RECEPCAO]', '(62) 99999-8888'), 'https://api.whatsapp.com/send?phone=5562999998888');
  assert.strictEqual(f('', '5562999998888'), 'https://api.whatsapp.com/send?phone=5562999998888');
  assert.strictEqual(f('', ''), '');
  assert.strictEqual(f('', '123'), '', 'número curto demais não vira link');
});

test('SOF-17 aluna: prompts padrão e painel sem as ferramentas retiradas', () => {
  for (const arq of ['sofia-prompt.default.txt', 'sofia-prompt.setorbueno.txt']) {
    const p = ler('ChatBot', arq);
    for (const n of RETIRADAS) assert.ok(!p.includes(n), `${arq} não pode citar ${n}`);
    const sec = p.slice(p.indexOf('# ALUNAS CONTRATADAS'), p.indexOf('# FINALIZAÇÃO'));
    assert.match(sec, /Você NÃO consulta nem altera nada da aluna/);
    assert.match(sec, /chame chamar_recepcao/);
    assert.match(sec, /mande o link do WhatsApp da recepção/);
  }
  const painel = ler('Experimental', 'src', 'painel-sofia.js');
  for (const n of RETIRADAS) assert.ok(!painel.includes(n + ':'), `painel-sofia.js não pode ter o rótulo de ${n}`);
  assert.match(painel, /chamar_recepcao:'🎓 avisaria a recepção/);
  assert.match(painel, /a SoFIA responde dúvidas gerais, mas <b>não mexe na conta da aluna<\/b>/);
});
