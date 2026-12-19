# Distributed tile renderer implementation plan

> **For agentic workers:** Execute this plan task by task in the current session.

**Goal:** Demonstrate independent rendering work across Kubernetes workers and
continued rendering after a worker tab closes.

**Architecture:** A stateless Go HTTP renderer runs as a Kubernetes Deployment.
The browser discovers Ready replicas and forwards bounded tile requests. New
workers own their VM in separate same-origin tabs, linked by MessagePorts.

**Tech stack:** Go, k3s, unkernel, TypeScript, Bun, MessagePorts, xterm.

**Spec:** [Scaling demo](../../scaling-demo.md)

## Global constraints

- Keep node creation separate from deployment and replica scaling.
- Use the existing arm64 image and host-network TCP transport.
- Do not run heavy VM tests below 60 GiB free disk or beside heavy builds.
- Preserve the guestbook and database example.

## Review focus

- Closed tabs must reject pending operations and stop receiving traffic.
- Scheduling must prevent two renderer pods binding the same node port.
- Retry only bounded stateless GETs; never replay guestbook writes.
- Interrupted loads must release image URLs and stop issuing requests.
- Do not report emulated throughput as a production scaling benchmark.

## Tasks

- [x] Add the Go tile renderer with bounded inputs, identity headers, health,
      metrics, and HTTP behavior tests. Build the shared arm64 image.
- [x] Add the Deployment manifest and replica discovery/proxy routing. Verify
      scheduling constraints, unhealthy replica exclusion and GET retry behavior.
- [x] Add separate worker tabs through a Worker-compatible MessagePort endpoint.
      Verify handshake, closure and pending-operation rejection.
- [x] Add the traffic page and cluster controls. Verify checks, tests, build and
      browser output. Record any blocked full-cluster verification explicitly.

Full multi-VM validation remains blocked by the shared resource budgets.
Component and browser checks are recorded in [the walkthrough](../../scaling-demo.md).
