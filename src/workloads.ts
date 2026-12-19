import { sitePath } from "./site-path.ts";
import { stateMetricsManifest } from "./metrics.ts";
import { images } from "./images.ts";
// Workloads use explicit node addresses because the browser transport is TCP-only.
export const apps = [
  {
    id: "headlamp",
    name: "Headlamp",
    description: "Inspect nodes & pods",
    symbol: "H",
    port: 4466,
    node: 0,
    pod: "headlamp",
  },
  {
    id: "prometheus",
    name: "Prometheus",
    description: "Explore live metrics",
    symbol: "P",
    port: 9090,
    node: 0,
    pod: "prometheus",
  },
  {
    id: "grafana",
    name: "Grafana",
    description: "Cluster dashboard",
    symbol: "G",
    port: 3000,
    node: 0,
    pod: "grafana",
  },
  {
    id: "demo",
    name: "Guestbook",
    description: "App + PostgreSQL",
    symbol: "↗",
    port: 8080,
    node: 1,
    pod: "guestbook",
  },
] satisfies {
  id: DemoApp;
  name: string;
  description: string;
  symbol: string;
  port: number;
  node: number;
  pod: string;
}[];
export type DemoApp = "headlamp" | "prometheus" | "grafana" | "demo";
export function manifests(
  session: string,
  count: number,
  application?: DemoApp,
  includeGuestbook = true,
): string {
  if (!/^[a-zA-Z0-9-]+$/.test(session)) throw new Error("Invalid session");
  const worker = count > 1 ? "worker-1" : "control-1";
  const prefix = sitePath(`/apps/${session}`);
  const shared = `apiVersion: v1
kind: Namespace
metadata:
  name: browser-demo
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: browser-admin
  namespace: browser-demo
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: browser-admin
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cluster-admin
subjects:
  - kind: ServiceAccount
    name: browser-admin
    namespace: browser-demo
`;
  const headlamp = `apiVersion: v1
kind: ConfigMap
metadata:
  name: headlamp
  namespace: browser-demo
data:
  kubeconfig: |
    apiVersion: v1
    kind: Config
    clusters:
      - name: browser-kube
        cluster:
          server: https://10.77.0.1:6443
          certificate-authority: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
    contexts:
      - name: browser-kube
        context: {cluster: browser-kube, user: demo}
    current-context: browser-kube
    users:
      - name: demo
        user:
          tokenFile: /var/run/secrets/kubernetes.io/serviceaccount/token
---
apiVersion: v1
kind: Pod
metadata:
  name: headlamp
  namespace: browser-demo
spec:
  nodeName: control-1
  hostNetwork: true
  dnsPolicy: Default
  containers:
    - name: headlamp
      image: ${images.headlamp.tag}
      imagePullPolicy: Never
      args: ["-kubeconfig=/etc/headlamp/kubeconfig", "-watch-plugins-changes=false", "-base-url=${prefix}/headlamp", "-port=4466"]
      env:
        - name: KUBERNETES_SERVICE_HOST
          value: "10.77.0.1"
        - name: KUBERNETES_SERVICE_PORT
          value: "6443"
      readinessProbe:
        tcpSocket: { port: 4466 }
        initialDelaySeconds: 5
      volumeMounts:
        - {name: config, mountPath: /etc/headlamp, readOnly: true}
  serviceAccountName: browser-admin
  volumes:
    - name: config
      configMap: {name: headlamp}
`;
  const prometheus = `apiVersion: v1
kind: ConfigMap
metadata:
  name: prometheus
  namespace: browser-demo
data:
  prometheus.yml: |
    global:
      scrape_interval: 15s
    scrape_configs:
      - job_name: prometheus
        static_configs:
          - targets: ["127.0.0.1:9090"]
        metrics_path: ${prefix}/prometheus/metrics
${
  includeGuestbook
    ? `      - job_name: guestbook
        metrics_path: ${prefix}/demo/metrics
        static_configs:
          - targets: ["${count > 1 ? "10.77.0.2" : "127.0.0.1"}:8080"]
`
    : ""
}
      - job_name: kube-state-metrics
        static_configs:
          - targets: ["127.0.0.1:8081"]
      - job_name: kubernetes
        scheme: https
        bearer_token_file: /var/run/secrets/kubernetes.io/serviceaccount/token
        tls_config:
          ca_file: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
        static_configs:
          - targets: ["10.77.0.1:6443"]
---
apiVersion: v1
kind: Pod
metadata:
  name: prometheus
  namespace: browser-demo
spec:
  nodeName: control-1
  hostNetwork: true
  dnsPolicy: Default
  serviceAccountName: browser-admin
  containers:
    - name: prometheus
      image: ${images.prometheus.tag}
      imagePullPolicy: Never
      args: ["--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.retention.time=1h", "--web.external-url=${prefix}/prometheus", "--web.route-prefix=${prefix}/prometheus"]
      volumeMounts:
        - {name: config, mountPath: /etc/prometheus}
      readinessProbe:
        tcpSocket: {port: 9090}
  volumes:
    - name: config
      configMap: {name: prometheus}
`;
  const stateMetrics = stateMetricsManifest();
  const grafana = `apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana
  namespace: browser-demo
data:
  datasources.yaml: |
    apiVersion: 1
    datasources:
      - name: Prometheus
        uid: prometheus
        type: prometheus
        access: proxy
        url: http://127.0.0.1:9090${prefix}/prometheus
        isDefault: true
  dashboards.yaml: |
    apiVersion: 1
    providers:
      - name: Browsernetes
        options:
          path: /var/lib/grafana/dashboards
  browser-kube.json: |
    {"title":"Browsernetes","uid":"browser-kube","schemaVersion":41,"version":1,"refresh":"15s","time":{"from":"now-15m","to":"now"},"panels":[{"id":1,"title":"Guestbook requests per second","type":"timeseries","gridPos":{"h":9,"w":12,"x":0,"y":0},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"rate(demo_requests_total[1m])","refId":"A"}]},{"id":2,"title":"Kubernetes API requests per second","type":"timeseries","gridPos":{"h":9,"w":12,"x":12,"y":0},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"sum(rate(apiserver_request_total[1m]))","refId":"A"}]},{"id":3,"title":"Scrape targets up","type":"stat","gridPos":{"h":5,"w":12,"x":0,"y":9},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"sum(up)","refId":"A"}]},{"id":4,"title":"Kubernetes nodes ready","type":"stat","gridPos":{"h":5,"w":12,"x":12,"y":9},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"sum(kube_node_status_condition{condition=\"Ready\",status=\"true\"})","refId":"A"}]},{"id":5,"title":"Pods ready by node","type":"timeseries","gridPos":{"h":8,"w":12,"x":0,"y":14},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"sum by (node) (kube_pod_status_ready{condition=\"true\"} * on(namespace,pod,uid) group_left(node) kube_pod_info)","refId":"A","legendFormat":"{{node}}"}]},{"id":6,"title":"Container restarts by pod","type":"timeseries","gridPos":{"h":8,"w":12,"x":12,"y":14},"datasource":{"uid":"prometheus","type":"prometheus"},"targets":[{"expr":"sum by (namespace,pod) (kube_pod_container_status_restarts_total)","refId":"A","legendFormat":"{{namespace}}/{{pod}}"}]}]}
---
apiVersion: v1
kind: Pod
metadata:
  name: grafana
  namespace: browser-demo
spec:
  nodeName: control-1
  hostNetwork: true
  dnsPolicy: Default
  containers:
    - name: grafana
      image: ${images.grafana.tag}
      imagePullPolicy: Never
      env:
        - {name: GF_DATABASE_PATH, value: "/tmp/grafana.db"}
        - {name: GF_SERVER_ROOT_URL, value: "http://localhost:3000${prefix}/grafana/"}
        - {name: GF_SERVER_SERVE_FROM_SUB_PATH, value: "true"}
        - {name: GF_AUTH_ANONYMOUS_ENABLED, value: "true"}
        - {name: GF_AUTH_ANONYMOUS_ORG_ROLE, value: "Admin"}
        - {name: GF_AUTH_DISABLE_LOGIN_FORM, value: "true"}
        - {name: GF_USERS_ALLOW_SIGN_UP, value: "false"}
        - {name: GF_ANALYTICS_REPORTING_ENABLED, value: "false"}
        - {name: GF_ANALYTICS_CHECK_FOR_UPDATES, value: "false"}
        - {name: GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH, value: "/var/lib/grafana/dashboards/browser-kube.json"}
      readinessProbe:
        tcpSocket: {port: 3000}
      volumeMounts:
        - {name: runtime, mountPath: /tmp}
        - {name: config, mountPath: /etc/grafana/provisioning/datasources/datasources.yaml, subPath: datasources.yaml}
        - {name: config, mountPath: /etc/grafana/provisioning/dashboards/dashboards.yaml, subPath: dashboards.yaml}
        - {name: config, mountPath: /var/lib/grafana/dashboards/browser-kube.json, subPath: browser-kube.json}
  volumes:
    - name: runtime
      emptyDir: {medium: Memory, sizeLimit: 128Mi}
    - name: config
      configMap: {name: grafana}
`;
  const demo = `apiVersion: v1
kind: Pod
metadata:
  name: postgres
  namespace: browser-demo
spec:
  nodeName: ${worker}
  hostNetwork: true
  dnsPolicy: Default
  containers:
    - name: postgres
      image: ${images.postgres.tag}
      imagePullPolicy: Never
      env:
        - {name: POSTGRES_USER, value: demo}
        - {name: POSTGRES_PASSWORD, value: browser-kube}
        - {name: POSTGRES_DB, value: guestbook}
        - {name: PGDATA, value: /var/lib/postgresql/data/pgdata}
      readinessProbe:
        exec:
          command: ["pg_isready", "-U", "demo", "-d", "guestbook"]
      volumeMounts:
        - {name: data, mountPath: /var/lib/postgresql/data}
  volumes:
    - name: data
      emptyDir: {}
---
apiVersion: v1
kind: Pod
metadata:
  name: guestbook
  namespace: browser-demo
spec:
  nodeName: ${worker}
  hostNetwork: true
  dnsPolicy: Default
  containers:
    - name: guestbook
      image: ${images.guestbook.tag}
      imagePullPolicy: Never
      env:
        - {name: DATABASE_URL, value: "postgres://demo:browser-kube@127.0.0.1:5432/guestbook?sslmode=disable"}
        - {name: BASE_PATH, value: "${prefix}/demo"}
      readinessProbe:
        httpGet: {path: "${prefix}/demo/healthz", port: 8080}
        initialDelaySeconds: 5
`;
  const templates = {
    headlamp,
    prometheus: prometheus + "---\n" + stateMetrics,
    grafana,
    demo,
  };
  const exposed = [
    ...apps.map((a) => ({ name: a.pod, port: a.port })),
    { name: "postgres", port: 5432 },
  ];
  const selected = application
    ? [templates[application]]
    : Object.values(templates);
  const configured = selected.map((template) => {
    let result = template;
    for (const app of exposed) {
      const metadata = `  name: ${app.name}\n  namespace: browser-demo\n`;
      if (!result.includes(metadata)) continue;
      result = result.replace(
        metadata,
        `${metadata}  labels: {app: ${app.name}}\n`,
      );
      result += `\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: ${app.name}\n  namespace: browser-demo\nspec:\n  selector: {app: ${app.name}}\n  ports: [{port: ${app.port}, targetPort: ${app.port}, protocol: TCP}]\n`;
    }
    return result;
  });
  return [shared, ...configured].join("\n---\n");
}
