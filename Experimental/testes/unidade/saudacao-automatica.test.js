// SOF-23: boas-vindas de anúncio ou saudação automática sai do número da SoFIA sem ninguém digitar — não
// pausa a SoFIA nem aparece como "Direto pelo WhatsApp" (Bueno, 23/12/2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ehAntiga, pistas, ehAutomatica, corrigirGravadas, textosConhecidos } = require('../../src/saudacao-automatica');

const T0 = Date.parse('2026-12-23T11:00:00Z'), SEG = 1000, MIN = 60 * SEG;
const PROMO = 'Olá! Você foi convocada para a Copa Slim 2026! Quer saber mais sobre o Plano de 2X com 35% OFF?';
const ela = (em, texto = 'Bom dia!') => ({ autor: 'aluna', texto, em });
const gente = (em, texto = 'Oi, tudo bem?') => ({ autor: 'humano', tipo: 'wpp', texto, em });

test('SOF-23 saudação automática do WhatsApp: texto longo na mesma hora da mensagem dela não é gente; resposta de verdade continua pausando', () => {
  const caso = (o) => ehAutomatica({ texto: PROMO, saiuEm: T0 + 1 * SEG, entrouEm: T0, msgs: [ela(T0)], ...o });
  assert.strictEqual(caso(), true);
  assert.strictEqual(caso({ saiuEm: T0 + 20 * SEG }), false, 'depois de 20 s pode ser alguém digitando');
  assert.strictEqual(caso({ texto: 'Bom dia!' }), false, 'texto curto pode ser gente');
  assert.strictEqual(caso({ entrouEm: 0 }), false, 'ela não escreveu: a recepção começou a conversa');
  assert.strictEqual(caso({ saiuEm: T0 - 10 * SEG }), false, 'saiu antes de ela escrever');
  assert.strictEqual(caso({ msgs: [gente(T0 - 5 * MIN), ela(T0)] }), false, 'a recepção está na conversa: a resposta cruzou com a dela');
  assert.strictEqual(caso({ msgs: [gente(T0 - 3 * 60 * MIN), ela(T0)] }), true, 'a recepção saiu há horas');
  // a mesma saudação já reconhecida vale também atrasada (celular sem internet)
  const conhecidas = textosConhecidos([{ msgs: [{ autor: 'sofia', tipo: 'saudacao', texto: PROMO, em: T0 }] }]);
  assert.strictEqual(caso({ saiuEm: T0 + 40 * MIN, conhecidas }), true);
  assert.strictEqual(caso({ texto: 'Oi! Vi aqui a sua dúvida, o horário das 7h tem vaga sim.', saiuEm: T0 + 40 * MIN, conhecidas }), false);
});

test('SOF-23 as que já estavam gravadas como resposta manual são corrigidas uma vez; as da recepção ficam', () => {
  const daSaudacao = { msgs: [ela(T0), gente(T0 + 3 * SEG, PROMO), ela(T0 + MIN, 'Vocês abrem sábado?')] };
  const outra = { msgs: [ela(T0), gente(T0 + 2 * MIN, PROMO + ' digitado com calma pela recepção')] };
  assert.strictEqual(corrigirGravadas([daSaudacao, outra]), 1);
  assert.deepStrictEqual([daSaudacao.msgs[1].autor, daSaudacao.msgs[1].tipo], ['sofia', 'saudacao']);
  assert.strictEqual(outra.msgs[1].autor, 'humano');
  assert.strictEqual(corrigirGravadas([daSaudacao, outra]), 0);
  // não conta como resposta: a espera dela continua aberta
  const at = require('../../src/atendimento');
  assert.strictEqual(at.esperando({ a: { nome: 'Ana', msgs: daSaudacao.msgs.slice(0, 2) } }, { agora: T0 + 30 * MIN }).length, 1);
  assert.strictEqual(at.tempos({ a: { msgs: daSaudacao.msgs.slice(0, 2) } }, T0 - MIN, T0 + MIN).n, 0);
});

test('SOF-23 SOF-01 na SoFIA: a automática é conferida antes de pausar a conversa', () => {
  const ts = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const f = ts.slice(ts.indexOf('async function tratarRespostaManual('), ts.indexOf('const sair = async'));
  const i = f.indexOf('saudacaoAuto.ehAutomatica('), j = f.indexOf('assumirConversa(tel);');
  assert.ok(i > 0 && j > i && /return;/.test(f.slice(i, j)));
  assert.match(ts, /anotarEntrada\(jidParaTel\(msg\.from\), msg\);/, 'anota a chegada na hora, antes da fila');
  assert.match(ts, /saudacaoAuto\.corrigirGravadas\(inbox\.values\(\)\)/);
});

test('SOF-23 origem no registro da SoFIA: mostra o anúncio quando o WhatsApp informa, sem texto da conversa nem telefone', () => {
  const p = pistas({ body: 'Bom dia!', from: '5562999990001@c.us', ctwaContext: { sourceUrl: 'https://fb.me/exemplo', title: 'Copa Slim', thumbnail: null } });
  assert.match(p, /ctwaContext\.sourceUrl=https:\/\/fb\.me\/exemplo/);
  assert.match(p, /ctwaContext\.title=Copa Slim/);
  assert.ok(!/Bom dia|99999/.test(p));
  assert.strictEqual(pistas({ body: 'Oi', from: 'x' }), ''); assert.strictEqual(pistas(undefined, null), '');
});

test('SOF-23 mensagem antiga entregue de novo pelo WhatsApp não entra como resposta de agora; a de minutos atrás ainda vale', () => {
  assert.strictEqual(ehAntiga(T0 - 150 * 24 * 60 * MIN, T0), true, 'texto do anúncio de meses atrás');
  assert.strictEqual(ehAntiga(T0 - 61 * MIN, T0), true);
  assert.strictEqual(ehAntiga(T0 - 10 * MIN, T0), false, 'a recepção respondeu e o celular ficou sem internet');
  assert.strictEqual(ehAntiga(T0, T0), false); assert.strictEqual(ehAntiga(0, T0), false, 'sem data: trata como de agora');
  const ts = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const f = ts.slice(ts.indexOf('async function tratarRespostaManual('), ts.indexOf('const sair = async'));
  const i = f.indexOf('saudacaoAuto.ehAntiga(instanteDe(msg))');
  assert.ok(i > 0 && i < f.indexOf('ehMsgAnuncio(corpo)') && i < f.indexOf('assumirConversa(tel);'), 'conferida antes da etiqueta e da pausa');
});
