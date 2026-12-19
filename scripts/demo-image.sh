#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../guest/demo"
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o demo .
cd ../..
docker build --platform linux/arm64 -t browser-kube/guestbook:v3 guest/demo
docker save --platform linux/arm64 browser-kube/guestbook:v3 -o public/guestbook.tar
