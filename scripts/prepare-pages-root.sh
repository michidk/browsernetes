#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -f scripts/node-image.Dockerfile -t browser-kube-node-image:trixie .
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" browser-kube-node-image:trixie sh -ec '
root=$(mktemp -d /work/.cache/pages-root.XXXXXX)
trap '\''rm -r "$root"'\'' EXIT
fsck.erofs --extract="$root" public/alpine.erofs
mkdir -p "$root/usr/bin"
cp public/k3s-arm64 "$root/usr/bin/k3s"
chmod +x "$root/usr/bin/k3s"
ln -sf k3s "$root/usr/bin/kubectl"
mkfs.erofs -L kwroot -T 0 public/node.erofs "$root"
'
