# Playground workspace implementation plan

Goal: make Browsernetes a clear learning and experimentation workspace and give
each worker a live node overview. Keep the existing static TypeScript stack.
Spec: ../specs/2026-11-28-playground-workspace-design.md

- [x] Record product purpose, constraints and layout direction in AGENTS.md,
      PRODUCT.md and DESIGN.md.
- [x] Replace the long dashboard with five navigable views and a terminal drawer.
      Preserve existing form IDs and handlers in src/index.html and src/main.ts.
      Add src/workspace.ts for navigation and contextual next steps. Rebuild CSS.
- [x] Add a schema-derived node snapshot in src/node-info.ts. Extend the
      MessagePort control union and NodeTab to send snapshots. Cluster updates
      provide actual node metadata and pod images. Test snapshot boundaries and
      per-node filtering without changing the VM command protocol.
- [x] Rebuild public/node.html and src/node-page.ts with node facts, pod inventory,
      relevant activity, connection freshness and terminal. Render external values
      with textContent and keep normal terminal/heartbeat forwarding.
- [x] Run Bun tests, TypeScript and production build. Inspect desktop/narrow
      layouts and navigation; boot a real control/worker pair to verify live node
      snapshots, terminal forwarding and closing-tab behavior. Keep checks focused.

Review focus: hidden forms retain state; terminal fits after opening its drawer;
empty/booting/stale views are truthful; worker snapshots cannot cross node
identities; long pod names and errors cannot overflow the workspace.

Validation evidence: ../../workspace-verification.md.
