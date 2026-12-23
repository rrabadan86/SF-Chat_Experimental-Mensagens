'use strict';
// Marcador de nome que a IA às vezes copia dos exemplos do prompt ("[Nome]", "{nome}", "<nome da
// aluna>", "[seu nome]", "[NOME_DA_ALUNA]"): nunca vai para a lead. Com o nome, vira o primeiro
// nome; sem ele, sai junto com a vírgula/espaço grudados ("Bom dia, [Nome]! Tudo bem?" → "Bom dia!
// Tudo bem?"). Usado pela SoFIA (ChatBot/sofia.ts: respostas e follow-up; sofia-listener.ts: campanhas).
//
// É marcador: um [ ], { }, < > ou « » curto que fala de nome. "[nome completo]" e "[nome e e-mail]"
// NÃO são: é a SoFIA pedindo os dados do agendamento. Parênteses também ficam de fora.
const ABRE = '(?:\\[|\\{\\{?|<|«)', FECHA = '(?:\\]|\\}\\}?|>|»)';
const DE_QUEM = '(?:d[aoe]\\s+|del[ae]|da(?=\\s))?(?:(?:primeir[oa]\\s+)?(?:alun[ao]|lead|client[ea]|contato|pessoa|usu[aá]ri[ao]|ela|você|voce))?';
const fonte = `${ABRE}\\s*(?:(?:insir[ae]|coloque|use)\\s+(?:o\\s+)?)?(?:o\\s+)?(?:seu\\s+|primeiro[\\s_]+)*(?:nome|name)(?:[\\s_]*/[\\s_]*apelido)?[\\s_]*${DE_QUEM.replace(/\\s\+/g, '[\\s_]+')}\\s*${FECHA}`;
const re = (extra) => new RegExp(extra.replace('M', () => fonte), 'gi');

function semMarcadorDeNome(texto, nome) {
  const t = String(texto || '');
  if (!re('M').test(t)) return t;
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
  if (primeiro) return t.replace(re('M'), () => primeiro); // função: nome com "$" não é comando de troca
  return t
    .replace(re('\\s*,\\s*M'), '')   // vírgula ANTES: "Bom dia, [Nome]" → "Bom dia"
    .replace(re('M\\s*,\\s*'), '')   // vírgula DEPOIS: "[Nome], tudo bem?" → "tudo bem?"
    .replace(re('M'), '')
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .replace(/[ \t]+([!?.,;:])/g, '$1')
    .replace(/^[\s,;:!?.]+/, '')
    .trim()
    .replace(/^\p{Ll}/u, (c) => c.toUpperCase()); // "[nome], tudo bem?" → "Tudo bem?"
}

module.exports = { semMarcadorDeNome };
