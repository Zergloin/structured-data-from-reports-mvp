#!/bin/bash
# Публичный словарь. Ключ LiteLLM здесь не используется.
set -euo pipefail
mkdir -p .local/model
file=.local/model/tokenizer.json
sha=5f9e4d4901a92b997e463c1f46055088b6cca5ca61a6522d1b9f64c4bb81cb42
if [[ -f "$file" ]] && echo "$sha  $file" | sha256sum --check --status; then exit 0; fi
curl --proto '=https' --proto-redir '=https' --fail --location --retry 2 \
  https://huggingface.co/Qwen/Qwen3.5-35B-A3B/resolve/main/tokenizer.json -o "$file.part"
echo "$sha  $file.part" | sha256sum --check
mv "$file.part" "$file"
