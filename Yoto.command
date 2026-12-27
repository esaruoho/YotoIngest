#!/bin/bash
# Double-click me. Leave the window open while you want folder changes to reach the card.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:$HOME/.nvm/versions/node/v20.19.5/bin:$PATH"
./yoto
echo; read -r -p "Press Return to close."
