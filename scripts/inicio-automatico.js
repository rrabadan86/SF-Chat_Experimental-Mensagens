#!/usr/bin/env node
/**
 * inicio-automatico.js (DEP-10) — os programas voltam sozinhos quando o servidor reinicia.
 *
 * O instalador só LEMBRAVA de rodar "pm2 startup". Na Asa Norte (29/12/2026) o servidor
 * reiniciou e painel, robô, SoFIA e formulário das duas lojas ficaram parados. Agora o
 * instalador liga, e o slimfit-atualizar confere e liga nos servidores que já existem.
 *
 *   node scripts/inicio-automatico.js      liga (se precisar) e diz como ficou
 *
 * → { estado: 'ja' | 'ligado' | 'falhou' | 'nao-se-aplica', erro? }
 * O "pm2 save" (a lista que volta) só é feito ao ligar e com algum programa na lista: salvar a
 * lista vazia apagaria a que traz tudo de volta.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');

const rodar = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim();

function programas(sh) {
  try { const t = sh('pm2', ['jlist']); const m = /\[\s*(\{|\])/.exec(t); return JSON.parse(m ? t.slice(m.index) : t).filter((p) => p && !(p.pm2_env || {}).pmx_module); }
  catch (_) { return []; }
}

function ligar({ sh = rodar, systemd = fs.existsSync('/run/systemd/system'), uid = process.getuid ? process.getuid() : -1 } = {}) {
  if (!systemd || uid !== 0) return { estado: 'nao-se-aplica' };
  // is-enabled sai com erro quando está desligado ou não existe
  const ligado = () => { try { return sh('systemctl', ['is-enabled', 'pm2-root']) === 'enabled'; } catch (_) { return false; } };
  if (ligado()) return { estado: 'ja' };
  if (!programas(sh).length) return { estado: 'falhou', erro: 'nenhum programa no PM2 agora' };
  try {
    sh('pm2', ['startup', 'systemd', '-u', 'root', '--hp', '/root']);
    sh('pm2', ['save']);
  } catch (e) { return { estado: 'falhou', erro: String((e && (e.stderr || e.message)) || e).trim().split('\n')[0] }; }
  return ligado() ? { estado: 'ligado' } : { estado: 'falhou', erro: 'o serviço pm2-root não ficou ligado' };
}

function texto(r) {
  if (r.estado === 'ligado') return '✅ Início automático ligado: se o servidor reiniciar, tudo volta sozinho.';
  if (r.estado === 'falhou') return `⚠️  Não consegui ligar o início automático (${r.erro}). Se o servidor reiniciar, os programas NÃO voltam sozinhos — rode: pm2 startup   e depois: pm2 save`;
  return '';
}

module.exports = { ligar, texto, programas };
if (require.main === module) { const r = ligar(); console.log(texto(r) || (r.estado === 'ja' ? '✔ Início automático já estava ligado.' : 'Início automático: não se aplica aqui.')); }
