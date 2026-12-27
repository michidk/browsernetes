# Playground workspace

Keep the existing blue, white and pale-blue palette. Use a compact application
shell, one row of pill tabs under the header, and a clear central work area.
Rounded cards, pill buttons and small motion keep it friendly. Familiar navigation
and tables carry the tasks. The signature is a live topology where a browser tab
is a node and pods appear on the node that runs them.

A quiet entry page states "Run Kubernetes in your browser. One tab. One node."
Four cards show each example as a row of small tabs, one per node; the dashed
last card starts an empty cluster. Avoid exposing the workspace's controls until
a choice is made. Preserve the same blue palette across both stages.

Cluster leads with real startup progress, node/pod topology and application links.
Each node is drawn as a small browser window with measured CPU and RAM bars
(sampled in the guest every five seconds) and its pods as status chips.
The current tab is visibly control-1. Settings and reset are secondary. Experiments
contains optional application walkthroughs. Deploy contains image, manifest and
Helm workflows. Inspect contains live workloads and Service routes. Activity
contains lifecycle events and technical logs. A shared terminal drawer stays
available across the workspace. Avoid a long page of competing forms.

Worker pages use the same shell and palette, with a node identity/status header,
configured resource facts, pod table, relevant activity and a terminal. Live data
comes from the control plane over the existing authenticated MessagePort.

Use system sans for this operating tool, monospace for code and data. Primary
blue #1964bb, navy #183b60, pale ground #f3f7fc, border #d5e0ec. Meaningful green,
amber and red indicate health. One-pixel separators and whitespace establish
hierarchy. Responsive views scroll the tab row, stack the node windows and keep tables scrollable within their own area.
