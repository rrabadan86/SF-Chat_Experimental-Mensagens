/**
 * painel-troca-unidade.js — tela "🔀 Trocar de unidade" (PAI-17): só as unidades
 * liberadas para quem está logado (admin: todas de Perfis → Unidades).
 */
const { chrome, uiTopo, esc } = require('./painel-base');

function paginaTrocarUnidade(sess, destinos, semSenha) {
  const itens = destinos.map(u => `
    <form method="POST" action="/trocar-unidade/ir" class="card tu-item">
      <input type="hidden" name="url" value="${esc(u.url)}">
      <div class="tu-txt"><b>${esc(u.nome)}</b><span class="quando">${esc(u.url.replace(/^https?:\/\//, ''))}</span></div>
      <button type="submit" class="save">Entrar →</button>
    </form>`).join('');
  const como = semSenha
    ? 'Você entra direto, sem digitar a senha, com as permissões que tem <b>na outra unidade</b>.'
    : 'A outra unidade vai pedir o seu usuário e senha de lá.';
  const corpo = `<div class="wrap">
    ${uiTopo({ titulo: '🔀 Trocar de unidade', sub: 'Escolha a unidade para abrir o painel dela.' })}
    <style>.tu-item{display:flex;align-items:center;gap:12px;margin-bottom:8px}.tu-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}.tu-item .save{white-space:nowrap}</style>
    ${itens}
    <p class="quando" style="margin-top:12px">${como}</p>
  </div>`;
  return chrome({ tab: 'Trocar de unidade', h1: 'Trocar de unidade', p: '' }, 'trocar', corpo);
}

module.exports = { paginaTrocarUnidade };
