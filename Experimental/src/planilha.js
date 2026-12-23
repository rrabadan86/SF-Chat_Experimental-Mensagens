'use strict';
// Célula das planilhas (CSV) que o painel exporta. Além das aspas, neutraliza FÓRMULA: um nome
// digitado no formulário público como "=HYPERLINK(...)" rodava no Excel de quem abrisse a planilha.
// Texto que começa com = + - @ sai com um apóstrofo na frente (o Excel mostra como texto);
// número e telefone ("+55 62…", "-10,50") ficam como estão. A importação dos Contatos tira o apóstrofo.
function semFormula(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@\t\r]/.test(s) && !/^[+-][\d\s().,-]+$/.test(s) ? "'" + s : s;
}
function celula(v, sep = ';') {
  const s = semFormula(v);
  return s.includes(sep) || /["\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const lerCelula = (v) => String(v == null ? '' : v).replace(/^'(?=[=+\-@])/, '');
module.exports = { celula, lerCelula };
