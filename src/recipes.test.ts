import { expect, test } from "bun:test";
import { demoLink, readDemo } from "./recipes.ts";
test("demo URLs round-trip pinned chart values and discard unrelated query and session state", () => {
  const recipe = {
    kind: "chart",
    release: "example",
    namespace: "demo",
    source: {
      kind: "repository",
      repository: "https://example.org/charts",
      chart: "example",
      version: "1.2.3",
    },
    values: 'message: "a & b"\nreplicaCount: 2\n',
  } as const;
  const link = demoLink(
    "https://site.example/subdir/?token=secret#/cluster",
    recipe,
  );
  expect(readDemo(link)).toEqual(recipe);
  expect(new URL(link).pathname).toBe("/subdir/");
  expect(new URL(link).hash).toBe("#/deploy");
  expect(new URL(link).searchParams.has("token")).toBe(false);
  expect(readDemo("https://site.example/")).toBeUndefined();
});
test("untrusted recipe links reject invalid kinds, node counts, archive payloads and oversized values", () => {
  const invalid = [
    { kind: "podinfo", replicas: 0 },
    { kind: "podinfo", replicas: 7 },
    { kind: "shell", command: "echo bad" },
    {
      kind: "chart",
      release: "a",
      namespace: "b",
      source: { kind: "archive", bytes: [1] },
      values: "",
    },
    {
      kind: "chart",
      release: "a",
      namespace: "b",
      source: {
        kind: "repository",
        repository: "file:///etc",
        chart: "a",
        version: "1",
      },
      values: "",
    },
  ];
  for (const value of invalid)
    expect(() =>
      readDemo(
        `https://site.example/?demo=${encodeURIComponent(JSON.stringify(value))}`,
      ),
    ).toThrow();
  expect(() =>
    readDemo(`https://site.example/?demo=${"x".repeat(12001)}`),
  ).toThrow();
  expect(() =>
    demoLink("https://site.example/", {
      kind: "chart",
      release: "a",
      namespace: "b",
      source: { kind: "oci", chart: "oci://example.org/app", version: "1" },
      values: "x".repeat(6001),
    }),
  ).toThrow();
});

test("basic Podinfo and the optional failover experiment have distinct defaults", async () => {
  const { presetRecipe } = await import("./recipes.ts");
  expect(presetRecipe("podinfo")).toEqual({ kind: "podinfo", replicas: 1 });
  expect(presetRecipe("podinfo-failover")).toEqual({
    kind: "podinfo",
    replicas: 3,
  });
  expect(presetRecipe("headlamp")).toEqual({ kind: "headlamp" });
  const linked = readDemo(
    demoLink("https://site.example/", { kind: "podinfo", replicas: 3 }),
  );
  expect(linked).toEqual({ kind: "podinfo", replicas: 3 });
  expect(presetRecipe("podinfo")).toEqual({ kind: "podinfo", replicas: 1 });
});
test("recipe requirements reject insufficient ready capacity before deployment", async () => {
  const { recipeRequirements } = await import("./recipes.ts");
  const views = [{ phase: "ready" }, { phase: "ready" }];
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 1 }, views).allowed,
  ).toBe(true);
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 3 }, views),
  ).toMatchObject({ allowed: false, label: "Needs 3 ready nodes" });
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 3 }, views).hint,
  ).toContain("2 of 3");
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 3 }, [
      ...views,
      { phase: "joining" },
    ]).allowed,
  ).toBe(false);
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 3 }, [
      ...views,
      { phase: "ready" },
    ]).allowed,
  ).toBe(true);
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 1 }, [{ phase: "joining" }])
      .allowed,
  ).toBe(false);
  expect(
    recipeRequirements({ kind: "podinfo", replicas: 1 }, undefined),
  ).toMatchObject({ allowed: true, label: "Start demo" });
});
