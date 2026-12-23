// SOF-22: a IA às vezes copia o "[nome]" dos exemplos do prompt — nunca vai para a lead
// (follow-up de 21/12/2026: "Bom dia, [Nome]! Tudo bem?").
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { semMarcadorDeNome: f } = require('../../src/marcador-nome');

test('SOF-22 marcador de nome: vira o primeiro nome ou sai com a vírgula; texto sem marcador não muda', () => {
  assert.strictEqual(f('Bom dia, [Nome]! Tudo bem? Passando para saber se conseguiu falar com a recepção.', 'Ana'), 'Bom dia, Ana! Tudo bem? Passando para saber se conseguiu falar com a recepção.');
  assert.strictEqual(f('Bom dia, [Nome]! Tudo bem? Passando para saber se conseguiu falar com a recepção.', ''), 'Bom dia! Tudo bem? Passando para saber se conseguiu falar com a recepção.');
  assert.strictEqual(f('Que ótimo, [nome]! 💛 Qual dia fica melhor?', ''), 'Que ótimo! 💛 Qual dia fica melhor?');
  assert.strictEqual(f('[nome], tudo bem?', ''), 'Tudo bem?');
  assert.strictEqual(f('Oi, {nome}!', 'Maria'), 'Oi, Maria!');
  assert.strictEqual(f('Oi, <nome da aluna>!', ''), 'Oi!');
  assert.strictEqual(f('Olá [primeiro nome]! Tudo certo?', 'Júlia Souza'), 'Olá Júlia! Tudo certo?');
  assert.strictEqual(f('Seu nome completo, por favor? [NOME]', ''), 'Seu nome completo, por favor?');
  for (const t of ['Sem marcador nenhum.', 'O nome da turma é Funcional [manhã].', 'Me diga o seu nome e e-mail.']) assert.strictEqual(f(t, 'Ana'), t, `não mexe: ${t}`);
});

test('SOF-22 outros jeitos de escrever o marcador também não passam; pedido de dados e nome de turma ficam', () => {
  for (const m of ['[seu nome]', '[nome dela]', '[Name]', '[primeiro_nome]', '[NOME_DA_ALUNA]', '«nome»', '[nome/apelido]', '[insira o nome]', '{{nome}}', '[nome da pessoa]', '[nome do cliente]']) {
    assert.strictEqual(f(`Oi, ${m}! Tudo bem?`, 'Bia Lima'), 'Oi, Bia! Tudo bem?', m);
    assert.strictEqual(f(`Oi, ${m}! Tudo bem?`, ''), 'Oi! Tudo bem?', m);
  }
  for (const t of ['Me mande: [nome completo] e e-mail.', 'Turma [nome da turma]', 'Prof. [nome da professora]', 'Seu nome (nome) aqui']) assert.strictEqual(f(t, 'Bia'), t, t);
  for (const n of ['$&', "$'", '$1']) assert.strictEqual(f('Oi, [Nome]!', n), `Oi, ${n}!`, 'cifrão no nome não repete a frase');
});

test('SOF-22 a SoFIA passa toda mensagem da IA pela trava: resposta, follow-up (com o nome dos Contatos) e campanha', () => {
  const ts = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
  const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  assert.match(ts, /resposta = semMarcadorDeNome\(resposta, primeiroNomeDoContato\(telefone\)\);[\s\S]{0,400}conversa\.transcricao\.push\(\{ autor: "sofia", texto: resposta \}\);/, 'resposta: antes de guardar e de enviar');
  assert.match(ts, /return semMarcadorDeNome\(resp\.content\.filter[^\n]*, primeiroNome\);/, 'follow-up');
  assert.match(ts, /: "COMECE com uma saudação cordial adequada ao período de agora, SEM nome/, 'sem nome, o follow-up não pede nome na saudação');
  assert.match(li, /const nomeLead = \(c && c\.nome\) \|\| primeiroNomeDoContato\(tel\);/, 'follow-up: sem nome no WhatsApp, o dos Contatos');
  assert.match(li, /if \(primeiro\) return semMarcadorDeNome\(texto\.replace\(\/\\\{nome\\\}\/gi, primeiro\), primeiro\);/, 'campanha com nome');
  assert.match(li, /return semMarcadorDeNome\(texto, ""\)/, 'campanha sem nome');
});
