// Botão que chama uma função com o MESMO nome do id de um elemento (ex.: id="ntAtivar" e
// onclick="ntAtivar(this)"): dentro de um <form>, o navegador acha o elemento antes da função
// e o clique dá "ntAtivar is not a function" sem nada na tela (Notificações, 11/12/2026).
// Use window.nome(...) no onclick ou ids diferentes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', 'src');

test('botões: nenhum onclick/onchange chama uma função com o mesmo nome de um id ou name da tela', () => {
  const achados = [];
  for (const f of fs.readdirSync(SRC).filter(f => f.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(SRC, f), 'utf8');
    const nomes = new Set([...s.matchAll(/\b(?:id|name)=["']([A-Za-z_]\w*)["']/g)].map(m => m[1]));
    for (const m of s.matchAll(/\bon(?:click|change|input|submit|toggle)="([A-Za-z_]\w*)\(/g))
      if (nomes.has(m[1])) achados.push(`${f}:${s.slice(0, m.index).split('\n').length} chama ${m[1]}() e há um elemento com id/name "${m[1]}"`);
  }
  assert.deepStrictEqual(achados, [], achados.join('\n'));
});
