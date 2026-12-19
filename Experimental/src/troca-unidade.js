/**
 * troca-unidade.js — PAI-17: "🔀 Trocar de unidade" por usuário e entrada na outra
 * unidade sem digitar a senha de novo.
 *
 * Quem vê o quê: o admin vai para qualquer unidade de Perfis → Unidades; os outros só
 * para as unidades marcadas no cadastro deles (Perfis → Usuários). Nada marcado = o
 * botão nem aparece.
 *
 * Entrar sem senha: as unidades que confiam uma na outra têm a MESMA "chave da rede"
 * (REDE_CHAVE no Experimental/.env, salva pelo admin em Perfis → Unidades; a tela nunca
 * a mostra). A unidade de origem assina um bilhete curto (vale 60 s, uma vez só) com
 * o usuário, de onde vem e para onde vai. A de destino confere a assinatura, se o
 * bilhete é para ela, se a origem está na lista DELA, e se o usuário existe LÁ e está
 * liberado LÁ para voltar à unidade de origem (liberado nos dois lados) — e
 * abre a sessão com as permissões que ele tem LÁ. Admin só entra como admin se o
 * destino também o tem como admin. Sem chave (ou bilhete recusado) → login normal.
 */
const crypto = require('crypto');
const path = require('path');

const ENV_EXP = path.resolve(__dirname, '..', '.env');
const VALIDADE_MS = 60 * 1000;
const CHAVE_MIN = 32;
const FOLGA_MS = 30 * 1000; // relógios de servidores diferentes um pouco fora de hora

function chave(arq = ENV_EXP) {
  let v = '';
  try { v = require('./env-arquivo').ler('REDE_CHAVE', arq); } catch (_) {}
  return String(v || '').trim();
}
const temChave = (arq) => chave(arq).length >= CHAVE_MIN;
function novaChave() { return crypto.randomBytes(32).toString('base64url'); }
function chaveValida(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{32,200}$/.test(v.trim()); }

/** Unidades para onde esta sessão pode ir (sem a unidade atual). */
function destinos(sess, lista, aqui, obterUsuario) {
  const outras = (lista || []).filter(u => u && u.url && u.url !== aqui);
  if (!sess) return [];
  if (sess.admin) return outras;
  const u = obterUsuario ? obterUsuario(sess.usuario) : null;
  const pode = new Set((u && u.unidades) || []);
  return outras.filter(x => pode.has(x.url));
}

const b64 = (s) => Buffer.from(s).toString('base64url');
const assinar = (dado, k) => crypto.createHmac('sha256', k).update(dado).digest('base64url');

// dono: o usuário é o login principal (PAINEL_USER do .env) da unidade de origem — só ele vira o
// login principal da unidade de destino (um admin comum com o mesmo nome não vira).
function criarBilhete({ usuario, admin, dono, de, para, agora = Date.now(), k }) {
  if (!k || k.length < CHAVE_MIN) throw new Error('sem chave da rede');
  const payload = b64(JSON.stringify({ u: String(usuario || ''), a: admin ? 1 : 0, d: dono ? 1 : 0, de, para, exp: agora + VALIDADE_MS, n: crypto.randomBytes(9).toString('base64url') }));
  return payload + '.' + assinar(payload, k);
}

// n → expira em (um bilhete vale uma vez só). Guardado também em data/ para valer depois de
// reiniciar o painel (senão, nos 90 s do bilhete, o mesmo bilhete entrava de novo).
const ARQ_USADOS = path.resolve(__dirname, '..', 'data', 'rede-bilhetes-usados.json');
const _usados = new Map();
let _usadosLidos = false;
function lerUsados() {
  if (_usadosLidos) return; _usadosLidos = true;
  try { const o = JSON.parse(require('fs').readFileSync(ARQ_USADOS, 'utf8')) || {}; for (const [n, ate] of Object.entries(o)) if (Number(ate) > 0) _usados.set(n, Number(ate)); } catch (_) {}
}
function gravarUsados() {
  try {
    const fs = require('fs'); fs.mkdirSync(path.dirname(ARQ_USADOS), { recursive: true });
    const tmp = ARQ_USADOS + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(_usados))); fs.renameSync(tmp, ARQ_USADOS);
  } catch (_) {}
}
function conferirBilhete(t, { aqui, conhecidas, k, agora = Date.now(), usados } = {}) {
  const padrao = !usados;
  if (padrao) { lerUsados(); usados = _usados; }
  const nao = (motivo) => ({ ok: false, motivo });
  if (!k || k.length < CHAVE_MIN) return nao('sem-chave');
  const s = String(t || ''), i = s.indexOf('.');
  if (i < 1) return nao('formato');
  const payload = s.slice(0, i), sig = s.slice(i + 1), esp = assinar(payload, k);
  const bs = Buffer.from(sig), be = Buffer.from(esp); // compara os bytes (acento conta 2 bytes: comparar o texto lançava erro)
  if (bs.length !== be.length || !crypto.timingSafeEqual(bs, be)) return nao('assinatura');
  let o; try { o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (_) { return nao('formato'); }
  if (!o || typeof o !== 'object') return nao('formato');
  // folga de 30 s para relógios de servidores diferentes um pouco fora de hora
  if (!(o.exp > agora - FOLGA_MS) || o.exp > agora + VALIDADE_MS + FOLGA_MS) return nao('vencido');
  if (o.para !== aqui) return nao('destino');
  if (!(conhecidas || []).includes(o.de) || o.de === aqui) return nao('origem');
  for (const [n, ate] of usados) if (ate < agora) usados.delete(n);
  if (!o.n || usados.has(o.n)) return nao('repetido');
  usados.set(o.n, o.exp + FOLGA_MS); // guardado até o fim da folga: senão, nos 30 s de folga, o mesmo bilhete entrava de novo
  if (padrao) gravarUsados();
  return { ok: true, usuario: String(o.u || ''), admin: !!o.a, dono: !!o.d, de: o.de };
}

/** Página que leva o bilhete por POST (não fica no endereço nem no histórico). */
function paginaIr(para, bilhete, esc) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Trocando de unidade…</title></head>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:40px;color:#555">
<form id="f" method="POST" action="${esc(para)}/entrar-rede"><input type="hidden" name="t" value="${esc(bilhete)}"><noscript><button type="submit">Continuar</button></noscript></form>
<p>Entrando na outra unidade…</p><script>document.getElementById('f').submit()</script></body></html>`;
}

module.exports = { chave, temChave, novaChave, chaveValida, destinos, criarBilhete, conferirBilhete, paginaIr, VALIDADE_MS, CHAVE_MIN, ENV_EXP };
