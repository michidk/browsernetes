import { images } from "./images.ts";
export function stateMetricsManifest(): string {
  return `apiVersion: v1
kind: ServiceAccount
metadata: {name: state-metrics, namespace: browser-demo}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: {name: browser-state-metrics}
rules:
  - apiGroups: [""]
    resources: [nodes, pods, services, namespaces]
    verbs: [list, watch]
  - apiGroups: [apps]
    resources: [deployments, replicasets, statefulsets, daemonsets]
    verbs: [list, watch]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: {name: browser-state-metrics}
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: browser-state-metrics}
subjects:
  - {kind: ServiceAccount, name: state-metrics, namespace: browser-demo}
---
apiVersion: v1
kind: ConfigMap
metadata: {name: state-metrics, namespace: browser-demo}
data:
  kubeconfig: |
    apiVersion: v1
    kind: Config
    clusters:
      - name: local
        cluster:
          server: https://10.77.0.1:6443
          certificate-authority: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
    users:
      - name: reader
        user:
          tokenFile: /var/run/secrets/kubernetes.io/serviceaccount/token
    contexts:
      - name: local
        context: {cluster: local, user: reader}
    current-context: local
---
apiVersion: v1
kind: Pod
metadata:
  name: state-metrics
  namespace: browser-demo
  labels: {app: state-metrics}
spec:
  nodeName: control-1
  hostNetwork: true
  dnsPolicy: Default
  serviceAccountName: state-metrics
  containers:
    - name: state-metrics
      image: ${images.kubeStateMetrics.tag}
      imagePullPolicy: Never
      args: ["--kubeconfig=/etc/state-metrics/kubeconfig", "--port=8081", "--telemetry-port=8082", "--resources=nodes,pods,services,namespaces,deployments,replicasets,statefulsets,daemonsets"]
      resources:
        requests: {cpu: 10m, memory: 32Mi}
        limits: {memory: 128Mi}
      readinessProbe:
        tcpSocket: {port: 8081}
      volumeMounts:
        - {name: config, mountPath: /etc/state-metrics}
  volumes:
    - name: config
      configMap: {name: state-metrics}
`;
}
