#!/bin/bash
# GB Browser — lancement (macOS)
cd "$(dirname "$0")" || exit 1

if [ ! -d "node_modules" ]; then
    echo "[*] Premier lancement — installation..."
    npm install
    if [ $? -ne 0 ]; then
        echo "[X] Erreur. Lance install.command d'abord."
        read -p "Appuie sur Entrée pour fermer"
        exit 1
    fi
fi

ELECTRON="node_modules/.bin/electron"
if [ -x "$ELECTRON" ]; then
    echo "[*] Lancement de GB Browser..."
    echo "[*] Log: ~/Library/Application Support/gb-browser/gb-debug.log"
    echo
    "$ELECTRON" . 2>&1
    if [ $? -ne 0 ]; then
        echo
        echo "[!] GB Browser a crashé (code: $?)"
        echo "[!] Regarde le log: ~/Library/Application Support/gb-browser/gb-debug.log"
        echo
        read -p "Appuie sur Entrée pour fermer"
    fi
else
    echo "[X] Electron introuvable. Lance install.command d'abord."
    read -p "Appuie sur Entrée pour fermer"
    exit 1
fi
