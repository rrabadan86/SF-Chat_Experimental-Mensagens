#!/usr/bin/env python3
"""Leva as experimentais FUTURAS do EVO para o Fitily na virada da loja (FIT-08).

    python3 migrar_experimentais_fitily.py              (simulação: não grava nada)
    python3 migrar_experimentais_fitily.py --executar   (marca no Fitily)

Chamado pelo painel (WhatsApp → Configuração → Sistema de gestão). A saída (stdout) é
só o JSON do resultado, na última linha; o mesmo resultado fica em
data/fitily-migracao-exp.json.
"""
import json
import sys

from evo_agendamento import fitily_migracao


def main():
    executar = "--executar" in sys.argv[1:]
    try:
        r = fitily_migracao.rodar(executar=executar)
    except Exception as e:  # noqa: BLE001 — o painel mostra a mensagem
        r = {"ok": False, "erro": str(e)}
    print(json.dumps(r, ensure_ascii=False))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
