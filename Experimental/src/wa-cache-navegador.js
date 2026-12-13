/**
 * Cache do navegador do WhatsApp Web (robô e SoFIA) — regra DEP-09.
 *
 * Setor Bueno, 13/12/2026: o cache de páginas do Chromium (pasta `Cache` do perfil) chegou a
 * 607 MB na SoFIA e 213 MB no robô; a parte de rede do navegador ficou lendo e regravando
 * esse cache sem parar (54% + 38% de CPU com a internet parada) e a Hostinger limitou o
 * servidor a 30% de CPU.
 *
 * Duas proteções, usadas pelo robô (wa-client.js) e pela SoFIA (sofia-listener.ts):
 *   ARGS            → limita o cache do navegador a 100 MB (o Chromium apaga o mais velho);
 *   limparSeGrande  → ao subir (navegador ainda fechado), se `Cache` + `Code Cache` passam de
 *                     150 MB, apaga essas duas pastas.
 * NUNCA mexe no login: IndexedDB, Local Storage, Service Worker e o resto do perfil ficam.
 */
const fs = require('fs');
const path = require('path');

const LIMITE_BYTES = 100 * 1024 * 1024;
const ARGS = [`--disk-cache-size=${LIMITE_BYTES}`];
const PASTAS = ['Cache', 'Code Cache'];   // só cache de páginas e de código — o login não fica aqui

function tamanho(dir, teto = Infinity) {
  let total = 0;
  const pilha = [dir];
  while (pilha.length && total <= teto) {
    const d = pilha.pop();
    let itens;
    try { itens = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const it of itens) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) pilha.push(p);
      else { try { total += fs.statSync(p).size; } catch (_) {} }
    }
  }
  return total;
}

/** `authDir` = o dataPath do LocalAuth (a sessão fica em <authDir>/session). */
function limparSeGrande(authDir, { limiteMB = 150, log = () => {} } = {}) {
  const perfil = path.join(authDir, 'session', 'Default');
  const alvos = PASTAS.map(n => path.join(perfil, n)).filter(p => fs.existsSync(p));
  if (!alvos.length) return { limpou: false, mb: 0 };
  const teto = limiteMB * 1024 * 1024;
  const bytes = alvos.reduce((s, p) => s + tamanho(p, teto + 1), 0);
  const mb = Math.round(bytes / 1024 / 1024);
  if (bytes <= teto) return { limpou: false, mb };
  for (const p of alvos) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} }
  log(`🧹 cache do navegador do WhatsApp com ${mb}+ MB: apagado (o login fica; DEP-09).`);
  return { limpou: true, mb };
}

module.exports = { ARGS, PASTAS, LIMITE_BYTES, limparSeGrande, tamanho };
