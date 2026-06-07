#!/bin/bash
# email-hub: poll for new emails and classify them
cd /Users/ding/projects/email-hub
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
export DEEPSEEK_API_KEY=$(pass show deepseek/api_key 2>/dev/null)
npx tsx src/index.ts poll >> /tmp/email-hub-poll.log 2>&1
