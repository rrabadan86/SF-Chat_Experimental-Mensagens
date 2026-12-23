'use strict';
// SOF-23: a saudação/ausência AUTOMÁTICA do WhatsApp Business (ou de um anúncio) sai do número da
// SoFIA sem ninguém digitar. A SoFIA achava que era a recepção respondendo pelo celular e se pausava
// (Bueno, 23/12/2026: "Bom dia!" às 08:00 e, no mesmo instante, um texto pronto de uma promoção).
//
// O WhatsApp não diz que a mensagem é automática. O que a denuncia: texto longo que sai em até 5 s da
// mensagem dela, sem nenhuma pessoa na conversa na última hora — ninguém digita isso nesse tempo.
// Texto já reconhecido assim uma vez vale sempre (o celular sem internet manda a saudação atrasada).
const PERTO_MS = 5000, TEXTO_MIN = 25, GENTE_MS = 60 * 60 * 1000;

const chaveTexto = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// saiuEm / entrouEm: instantes (ms) do WhatsApp; msgs: a conversa até aqui; conhecidas: Set de chaveTexto.
function ehAutomatica({ texto, saiuEm, entrouEm, msgs = [], conhecidas }) {
  const k = chaveTexto(texto);
  if (k.length < TEXTO_MIN) return false; // "Bom dia!" pode ser gente
  if (conhecidas && conhecidas.has(k)) return true;
  if (!entrouEm || !saiuEm) return false;
  const dif = saiuEm - entrouEm;
  if (dif < -1000 || dif > PERTO_MS) return false;
  return !msgs.some((m) => m && m.autor === 'humano' && saiuEm - (Number(m.em) || 0) < GENTE_MS);
}

// As que já estão gravadas como "resposta manual pelo celular" e eram automáticas. Na conversa gravada o
// horário tem o atraso do processamento (~3 s): aceita até 8 s, mas só texto bem longo (60+). Quantas mudou.
function corrigirGravadas(conversas) {
  let n = 0;
  for (const c of conversas) {
    const msgs = (c && Array.isArray(c.msgs)) ? c.msgs : [];
    msgs.forEach((m, i) => {
      if (!m || m.autor !== 'humano' || m.tipo !== 'wpp' || chaveTexto(m.texto).length < 60) return;
      const ant = msgs[i - 1];
      if (!ant || ant.autor !== 'aluna' || m.em - ant.em > 8000 || m.em < ant.em) return;
      if (msgs.slice(0, i).some((x) => x && x.autor === 'humano' && m.em - (Number(x.em) || 0) < GENTE_MS)) return;
      m.autor = 'sofia'; m.tipo = 'saudacao'; n++;
    });
  }
  return n;
}
function textosConhecidos(conversas) {
  const s = new Set();
  for (const c of conversas) for (const m of (c && c.msgs) || []) if (m && m.tipo === 'saudacao') { const k = chaveTexto(m.texto); if (k.length >= TEXTO_MIN) s.add(k); }
  return s;
}
module.exports = { ehAutomatica, corrigirGravadas, textosConhecidos };
