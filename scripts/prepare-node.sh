#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -f scripts/node-image.Dockerfile -t browser-kube-node-image:trixie .
timeout 1800 node scripts/prepare-node.mjs
