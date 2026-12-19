/**
 * sofia-juntar-loja.js — SOF-21 / NOV-04: liga a loja recém-instalada (2ª loja do mesmo
 * servidor) à SoFIA da loja que já estava lá. Uma SoFIA, um número, duas lojas.
 *
 * Roda NO SERVIDOR, de dentro da pasta da loja nova (o instalador chama depois do setup):
 *   node src/sofia-juntar-loja.js --principal /root/SF-Chat_Experimental-Mensagens [--recepcao 5561...]
 *
 * O que faz (só arquivos; quem reinicia os processos é o instalador):
 *   1. sofia-unidades.json no SOFIA_DIR da principal: a principal + esta loja (pasta, nome,
 *      etiqueta = nome, WhatsApp da recepção). Rodar de novo atualiza, não duplica.
 *   2. Experimental/.env desta loja: SOFIA_DIR e CONTATOS_DIR da principal, SOFIA_UNIDADE
 *      (o apelido desta loja) e PM2_APP_SOFIA (o processo da SoFIA da principal).
 *      ChatBot/.env desta loja: o mesmo SOFIA_DIR (a SoFIA DESTA pasta não roda).
 *   3. Experimental/.env da principal: SOFIA_UNIDADE (o apelido dela).
 * Nenhum segredo é copiado: a SoFIA lê o token do formulário desta loja no ChatBot/.env daqui.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const envArq = require('./env-arquivo');
const su = require('./sofia-unidades');

function lerEnv(arq) { try { return dotenv.parse(fs.readFileSync(arq)); } catch (_) { return {}; } }
const curto = (nome) => String(nome || '').replace(/^\s*studio\s+slimfit\s*/i, '').trim() || String(nome || '').trim();
const idDe = (s) => su.normNome(s).replace(/ /g, '');

/**
 * { principal: pasta da 1ª loja, nova: pasta desta loja, recepcao, pm2Sofia } →
 * { ok, unidades, sofiaDir, mudou: [...] } | { ok:false, erro }
 */
function juntar({ principal, nova, recepcao = '', pm2Sofia = '' }) {
  if (!principal || !path.isAbsolute(principal) || !nova || !path.isAbsolute(nova)) return { ok: false, erro: 'pastas inválidas' };
  if (path.resolve(principal) === path.resolve(nova)) return { ok: false, erro: 'a loja nova é a mesma pasta da principal' };
  const eP = lerEnv(path.join(principal, 'Experimental', '.env'));
  const eN = lerEnv(path.join(nova, 'Experimental', '.env'));
  const sofiaDir = String(eP.SOFIA_DIR || '').trim();
  if (!sofiaDir || !path.isAbsolute(sofiaDir)) return { ok: false, erro: 'a loja principal não tem SOFIA_DIR no Experimental/.env' };
  // A SoFIA só atende as duas se achar o formulário de CADA loja (SOFIA_BOOK_URL no ChatBot/.env
  // de cada uma). Sem isso os painéis ficariam "de duas lojas" e a SoFIA marcaria tudo na principal.
  if (!String(lerEnv(path.join(principal, 'ChatBot', '.env')).SOFIA_BOOK_URL || '').trim()) return { ok: false, erro: 'a loja principal não tem SOFIA_BOOK_URL no ChatBot/.env (o formulário dela)' };
  if (!String(lerEnv(path.join(nova, 'ChatBot', '.env')).SOFIA_BOOK_URL || '').trim()) return { ok: false, erro: 'a loja nova não tem SOFIA_BOOK_URL no ChatBot/.env (o formulário dela) — confira se a instalação terminou' };
  const idP = idDe(eP.PM2_SLUG) || 'principal', idN = idDe(eN.PM2_SLUG);
  if (!idN) return { ok: false, erro: 'a loja nova não tem PM2_SLUG no Experimental/.env' };
  if (idN === idP) return { ok: false, erro: 'as duas lojas têm o mesmo apelido' };
  const nomeP = curto(eP.STUDIO_NOME) || idP;
  let nomeN = curto(eN.STUDIO_NOME) || idN;
  if (su.normNome(nomeN) === su.normNome(nomeP)) nomeN = `${nomeN} (${idN})`; // nomes iguais viram etiquetas iguais

  // 1. unidades
  const arq = su.arquivo(sofiaDir);
  let atual = {}; try { atual = JSON.parse(fs.readFileSync(arq, 'utf8')) || {}; } catch (_) {}
  const lista = Array.isArray(atual.unidades) ? atual.unidades.filter((u) => u && u.id) : [];
  const achar = (id) => lista.find((u) => idDe(u.id) === id);
  let p = achar(idP);
  if (!p) { p = { id: idP, nome: nomeP, tag: nomeP }; lista.unshift(p); }
  for (const u of lista) u.principal = idDe(u.id) === idP;
  let n = achar(idN);
  if (!n) { n = { id: idN, nome: nomeN, tag: nomeN }; lista.push(n); }
  n.pasta = path.resolve(nova);
  const rec = String(recepcao || '').replace(/\D/g, '');
  if (rec) n.recepcao = rec;
  // 2 e 3. .env (antes do arquivo de unidades: se algo falhar aqui, nada liga pela metade)
  const mudou = [];
  const g = (nome, valor, a) => { const r = envArq.gravar(nome, valor, a); if (r && r.ok === false) throw new Error(`${nome}: ${r.erro}`); mudou.push(`${path.relative(path.dirname(path.dirname(a)), a)}: ${nome}`); };
  try {
    const expN = path.join(nova, 'Experimental', '.env');
    // SOFIA_UNIDADE primeiro: se parar no meio, a loja nova nunca fica apontando para a SoFIA e os
    // contatos da principal sem saber quem é (sem ela, o painel dela se trataria como a principal)
    g('SOFIA_UNIDADE', idN, expN);
    g('CONTATOS_DIR', path.join(principal, 'Experimental', 'data'), expN);
    g('SOFIA_DIR', sofiaDir, expN);
    if (pm2Sofia) g('PM2_APP_SOFIA', pm2Sofia, expN);
    // o vigia (watchdog) desta loja não procura mais a SoFIA dela (ela não sobe): sem isso, alerta
    // urgente de "SoFIA fora do PM2" a cada 5 min, e o conselho do alerta (pm2 start) não resolve
    const procs = String(eN.WATCHDOG_PROCS || '').split(',').map((x) => x.trim()).filter(Boolean);
    const semSofia = procs.filter((x) => x !== `${eN.PM2_SLUG}-sofia`);
    if (procs.length && semSofia.length !== procs.length) g('WATCHDOG_PROCS', semSofia.join(','), expN);
    const cbN = path.join(nova, 'ChatBot', '.env');
    if (fs.existsSync(cbN)) {
      // a trava PRIMEIRO: se parar no meio, a pasta nunca fica apontando para a sessão do WhatsApp
      // da outra loja sem a trava (a SoFIA desta pasta nunca sobe — o setup e ela mesma respeitam)
      g('SOFIA_COMPARTILHADA', '1', cbN);
      g('SOFIA_DIR', sofiaDir, cbN);
    }
    g('SOFIA_UNIDADE', idP, path.join(principal, 'Experimental', '.env'));
  } catch (e) { return { ok: false, erro: e.message }; }
  // 1. por último, o arquivo de unidades (é ele que liga a SoFIA das duas lojas)
  fs.mkdirSync(sofiaDir, { recursive: true });
  // desde: quando a SoFIA passou a atender as duas — antes disso, o histórico é só da principal.
  fs.writeFileSync(arq + '.tmp', JSON.stringify({ ...atual, desde: Number(atual.desde) || Date.now(), unidades: lista }, null, 2));
  fs.renameSync(arq + '.tmp', arq);

  return { ok: true, sofiaDir, unidades: lista.map((u) => ({ id: u.id, nome: u.nome, principal: !!u.principal })), mudou };
}

if (require.main === module) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? String(process.argv[i + 1] || '') : ''; };
  const r = juntar({ principal: arg('--principal'), nova: path.resolve(__dirname, '..', '..'), recepcao: arg('--recepcao'), pm2Sofia: arg('--pm2-sofia') });
  if (!r.ok) { console.log('❌ Não liguei a SoFIA compartilhada: ' + r.erro); process.exit(1); }
  console.log('✅ SoFIA compartilhada: ' + r.unidades.map((u) => u.nome + (u.principal ? ' (principal)' : '')).join(' + '));
  for (const m of r.mudou) console.log('   ✔ ' + m);
}

module.exports = { juntar };
