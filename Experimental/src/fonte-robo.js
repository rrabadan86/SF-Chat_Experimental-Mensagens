/**
 * fonte-robo.js — de onde o robô lê: EVO (navegador) ou Fitily (API), pela fonte-gestao
 * (FIT-02, FIT-07). Os jobs pedem o leitor aqui em vez de `new EvoScraper()`; o leitor do
 * Fitily tem os mesmos métodos e devolve os dados no mesmo formato.
 */
const fonteGestao = require('./fonte-gestao');

function ehFitily() { return fonteGestao.sistema() === 'fitily'; }

function novoLeitor() {
  if (ehFitily()) { const { FitilyScraper } = require('./fitily-scraper'); return new FitilyScraper(); }
  const EvoScraper = require('./evo-scraper');
  return new EvoScraper();
}

module.exports = { ehFitily, novoLeitor };
