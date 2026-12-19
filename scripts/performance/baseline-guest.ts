import { images } from "../../src/images.ts";
const pause = `--pause-image=${images.pause.tag}`;
function common(index: number) {
  return `mkdir -p /etc/cni/net.d /opt/cni /var/lib/rancher /data/k3s
if [ ! -e /var/lib/rancher/k3s ]; then ln -s /data/k3s /var/lib/rancher/k3s; fi
ln -sfn /var/lib/rancher/k3s/data/current/bin /opt/cni/bin
cat > /etc/cni/net.d/10-browser.conflist <<'CNI'
{"cniVersion":"1.0.0","name":"browser","plugins":[{"type":"bridge","bridge":"cni0","isGateway":true,"ipMasq":false,"ipam":{"type":"host-local","ranges":[[{"subnet":"10.42.${index}.0/24"}]],"routes":[{"dst":"0.0.0.0/0"}]}},{"type":"portmap","capabilities":{"portMappings":true}}]}
CNI
`;
}
export const serverScript =
  common(0) +
  `k3s server ${pause} --datastore-endpoint='sqlite:///tmp/browser-kube.db?_journal_mode=WAL&_busy_timeout=30000' --node-name=control-1 --node-ip=10.77.0.1 --advertise-address=10.77.0.1 --tls-san=10.77.0.1 --disable=traefik,servicelb,metrics-server,local-storage,coredns,gateway-api-crd --disable-helm-controller --flannel-backend=none --disable-network-policy --disable-kube-proxy --snapshotter=overlayfs --write-kubeconfig-mode=600 --kubelet-arg=fail-swap-on=false >/tmp/k3s.log 2>&1 &`;
export function agentScript(index: number, token: string) {
  return (
    common(index) +
    `k3s agent ${pause} --server=https://10.77.0.1:6443 --token='${token}' --node-name=worker-${index} --node-label=browser-kube-role=worker --node-ip=10.77.0.${index + 1} --snapshotter=overlayfs --kubelet-arg=fail-swap-on=false >/tmp/k3s.log 2>&1 &`
  );
}

export function workerKubeconfigScript(config: string) {
  const remote = config.replace(
    /https:\/\/127\.0\.0\.1:6443/g,
    "https://10.77.0.1:6443",
  );
  const encoded = btoa(remote);
  return `umask 077
mkdir -p /etc/rancher/k3s /root/.kube
printf '%s' '${encoded}' | base64 -d > /etc/rancher/k3s/k3s.yaml
cp /etc/rancher/k3s/k3s.yaml /root/.kube/config`;
}
