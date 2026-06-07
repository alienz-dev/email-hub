#!/bin/bash
# email-hub: send daily digest to Telegram
cd /Users/ding/projects/email-hub
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
export DEEPSEEK_API_KEY=$(pass show deepseek/api_key 2>/dev/null)
npx tsx src/index.ts digest --send >> /tmp/email-hub-digest.log 2>&1
