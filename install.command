#!/bin/bash
# GB Browser — Installation (macOS)
cd "$(dirname "$0")" || exit 1

echo
echo "  ============================================"
echo "  =     GB BROWSER — Installation (Mac)      ="
echo "  =     Groupe Barbaray                       ="
echo "  ============================================"
echo

# Check Node.js
if ! command -v node &>/dev/null; then
    echo "[!] Node.js n'est pas installé."
    echo "[*] Installe-le depuis https://nodejs.org ou avec Homebrew :"
    echo "    brew install node"
    echo
    read -p "Appuie sur Entrée pour fermer"
    exit 1
fi

echo "[OK] Node.js détecté"
echo "     Version: $(node --version)"
echo

# Install dependencies
echo "[*] Installation des dépendances..."
npm install
if [ $? -ne 0 ]; then
    echo "[X] Échec de l'installation des dépendances."
    read -p "Appuie sur Entrée pour fermer"
    exit 1
fi

# Check Electron
if [ -x "node_modules/.bin/electron" ]; then
    echo "[OK] Electron prêt"
else
    echo "[X] Electron introuvable. Réessaie ou vérifie npm."
    read -p "Appuie sur Entrée pour fermer"
    exit 1
fi

# Check Brave
if [ -d "/Applications/Brave Browser.app" ]; then
    echo "[OK] Brave détecté"
elif [ -d "/Applications/Google Chrome.app" ]; then
    echo "[OK] Google Chrome détecté (Brave non trouvé)"
else
    echo "[!] Ni Brave ni Chrome détectés dans /Applications"
    echo "    Installe Brave ou Chrome, ou indique le chemin dans Paramètres."
fi

echo
echo "  ============================================"
echo "  =   INSTALLATION TERMINÉE !                ="
echo "  =   Lance GB Browser : ./start.command      ="
echo "  =   Ou double-clique sur start.command       ="
echo "  ============================================"
echo
read -p "Appuie sur Entrée pour fermer"
