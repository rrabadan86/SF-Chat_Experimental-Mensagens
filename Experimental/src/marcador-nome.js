'use strict';
// Marcador de nome que a IA às vezes copia dos exemplos do prompt ("[Nome]", "{nome}", "<nome da
// aluna>", "[primeiro nome]"): nunca vai para a lead. Com o nome, vira o primeiro nome; sem ele,
// sai junto com a vírgula/espaço grudados ("Bom dia, [Nome]! Tudo bem?" → "Bom dia! Tudo bem?").
// Usado pela SoFIA (ChatBot/sofia.ts: respostas e follow-up; sofia-listener.ts: campanhas).
const fonte = '[\\[{<]\\s*(?:primeiro\\s+)?nome(?:\\s+d[aoe]\\s+[a-zà-ú]+)?\\s*[\\]}>]';
const re = (extra = '') => new RegExp(extra.replace('M', fonte), 'gi');

function semMarcadorDeNome(texto, nome) {
  const t = String(texto || '');
  if (!re('M').test(t)) return t;
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
  if (primeiro) return t.replace(re('M'), primeiro);
  return t
    .replace(re('\\s*,\\s*M'), '')   // vírgula ANTES: "Bom dia, [Nome]" → "Bom dia"
    .replace(re('M\\s*,\\s*'), '')   // vírgula DEPOIS: "[Nome], tudo bem?" → "tudo bem?"
    .replace(re('M'), '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([!?.,;:])/g, '$1')
    .replace(/^[\s,;:!?.]+/, '')
    .trim()
    .replace(/^\p{Ll}/u, (c) => c.toUpperCase()); // "[nome], tudo bem?" → "Tudo bem?"
}

module.exports = { semMarcadorDeNome };
