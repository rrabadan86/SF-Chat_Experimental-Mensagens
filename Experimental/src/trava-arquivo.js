'use strict';
// Trava entre processos para um arquivo JSON que mais de um processo grava fazendo
// ler → mudar → gravar (SOF-21: os painéis das duas lojas e a SoFIA gravam os mesmos
// arquivos na pasta da SoFIA). Sem a trava, se dois gravassem ao mesmo tempo, o último
// apagava a mudança do outro (ex.: a recepção assumiu a conversa e a SoFIA voltava a
// responder). Mesmo jeito da trava de contatos.js: um diretório "<arquivo>.lock"
// (mkdir é atômico); reentrante no mesmo processo; trava esquecida (processo morto) é
// desfeita depois de 15 s; ocupada por mais de 3 s → segue sem ela (como antes).
const fs = require('fs');

const nivel = new Map(), minhas = new Set(); // minhas: só apaga a trava que ESTE processo criou
function dormir(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) {} }

function travar(arq) {
  const n = nivel.get(arq) || 0;
  nivel.set(arq, n + 1);
  if (n > 0) return;
  const trava = arq + '.lock', ate = Date.now() + 3000;
  for (;;) {
    try { fs.mkdirSync(trava); minhas.add(arq); return; } catch (e) {
      if (e.code !== 'EEXIST') return; // pasta sem permissão etc.: segue sem trava
      try { if (Date.now() - fs.statSync(trava).mtimeMs > 15000) { fs.rmSync(trava, { recursive: true, force: true }); continue; } } catch (_) { continue; }
      if (Date.now() > ate) { console.warn(`[trava] ${arq} ocupado há 3 s — seguindo sem a trava`); return; }
      dormir(20);
    }
  }
}
function destravar(arq) {
  const n = nivel.get(arq) || 0;
  if (n > 1) { nivel.set(arq, n - 1); return; }
  nivel.delete(arq);
  if (!minhas.delete(arq)) return; // seguiu sem a trava: a que está lá é de outro processo
  try { fs.rmSync(arq + '.lock', { recursive: true, force: true }); } catch (_) {}
}

/** Executa fn() (ler → mudar → gravar o arquivo) com a trava do arquivo. */
function comTrava(arq, fn) {
  travar(arq);
  try { return fn(); } finally { destravar(arq); }
}

module.exports = { comTrava };
