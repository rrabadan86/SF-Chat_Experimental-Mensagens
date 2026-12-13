#!/usr/bin/env python3
"""Leva as experimentais FUTURAS do EVO para o Fitily na virada da loja (FIT-08).

    python3 migrar_experimentais_fitily.py              (simulação: não grava nada)
    python3 migrar_experimentais_fitily.py --executar   (marca no Fitily)
    python3 migrar_experimentais_fitily.py --diag-evo   (simula e mostra, sem telefones nem
                                                         e-mails, como o EVO respondeu à busca
                                                         do cadastro — para achar o problema)

Chamado pelo painel (WhatsApp → Configuração → Sistema de gestão). A saída (stdout) é
só o JSON do resultado, na última linha; o mesmo resultado fica em
data/fitily-migracao-exp.json.
"""
import json
import sys

from evo_agendamento import fitily_migracao


def main():
    executar = "--executar" in sys.argv[1:]
    if "--diag-evo" in sys.argv[1:]:
        import env_robo
        env_robo.carregar()
        diag = []
        r = fitily_migracao.rodar(executar=False, diag=diag)
        for i in r.get("itens") or []:
            if i.get("situacao") in ("sem_dados", "sem_email"):
                print(f"{i.get('dia')} {i.get('hora')} · {i.get('situacao')} · {i.get('motivo')}")
        for d in diag:
            print(json.dumps(d, ensure_ascii=False))
        print("(nenhum pedido ao EVO)" if not diag else f"({len(diag)} pedido(s) ao EVO)")
        return 0
    try:
        r = fitily_migracao.rodar(executar=executar)
    except Exception as e:  # noqa: BLE001 — o painel mostra a mensagem
        r = {"ok": False, "erro": str(e)}
    print(json.dumps(r, ensure_ascii=False))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
