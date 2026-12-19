import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir } from "node:fs/promises";
const version = "3.19.0";
const checksums = {
  arm64: {
    archive: "440cf7add0aee27ebc93fada965523c1dc2e0ab340d4348da2215737fc0d76ad",
    binary: "7d3a203aae4309843050f8984dd0b90c9c36e328510e0f3fb7bd18e7fe2f5183",
  },
  amd64: {
    archive: "a7f81ce08007091b86d8bd696eb4d86b8d0f2e1b9f6c714be62f82f96a594496",
    binary: "e4722a77de9df824214aaf19d43687c49f7cbcf3b107905acea002173777d486",
  },
};
async function matches(path: string, expected: string) {
  const file = Bun.file(path);
  return (
    (await file.exists()) &&
    createHash("sha256")
      .update(await file.bytes())
      .digest("hex") === expected
  );
}
export async function ensureHelm(architecture: keyof typeof checksums) {
  const cache = `.cache/helm-${architecture}`;
  const binary = `${cache}/linux-${architecture}/helm`;
  const target = architecture === "arm64" ? "public/helm-arm64" : binary;
  const notice = "public/licenses/helm-LICENSE.txt";
  if (
    (await matches(target, checksums[architecture].binary)) &&
    (await Bun.file(notice).exists())
  )
    return target;
  await mkdir(cache, { recursive: true });
  await mkdir("public/licenses", { recursive: true });
  if (
    !(await matches(binary, checksums[architecture].binary)) ||
    !(await Bun.file(`${cache}/linux-${architecture}/LICENSE`).exists())
  ) {
    const response = await fetch(
      `https://get.helm.sh/helm-v${version}-linux-${architecture}.tar.gz`,
    );
    if (!response.ok) throw new Error(`Helm download: HTTP ${response.status}`);
    const bytes = await response.bytes();
    if (
      createHash("sha256").update(bytes).digest("hex") !==
      checksums[architecture].archive
    )
      throw new Error("Helm archive checksum mismatch");
    const archive = `${cache}/helm.tgz`;
    await Bun.write(archive, bytes);
    const extraction = Bun.spawn(
      [
        "tar",
        "-xzf",
        archive,
        "-C",
        cache,
        `linux-${architecture}/helm`,
        `linux-${architecture}/LICENSE`,
      ],
      { stdout: "inherit", stderr: "inherit" },
    );
    if ((await extraction.exited) !== 0)
      throw new Error("Helm extraction failed");
  }
  if (!(await matches(binary, checksums[architecture].binary)))
    throw new Error("Helm binary checksum mismatch");
  if (target !== binary) await copyFile(binary, target);
  await copyFile(`${cache}/linux-${architecture}/LICENSE`, notice);
  await chmod(target, 0o755);
  return target;
}
