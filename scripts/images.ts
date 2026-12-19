import { mkdir } from "node:fs/promises";
import { images } from "../src/images.ts";
await mkdir("public/images", { recursive: true });
async function run(args: string[]) {
  const process = Bun.spawn(args, { stdout: "inherit", stderr: "inherit" });
  if ((await process.exited) !== 0) throw new Error(args.join(" "));
}
const selected = Bun.argv.slice(2);
for (const name of selected)
  if (!(name in images)) throw new Error(`Unknown image: ${name}`);
for (const [name, image] of Object.entries(images)) {
  if (!image.digest || (selected.length && !selected.includes(name))) continue;
  await run([
    "docker",
    "pull",
    "--platform",
    "linux/arm64",
    `${image.tag}@${image.digest}`,
  ]);
  await run(["docker", "tag", `${image.tag}@${image.digest}`, image.tag]);
  await run([
    "docker",
    "save",
    "--platform",
    "linux/arm64",
    image.tag,
    "-o",
    `public/images/${name}.tar`,
  ]);
}
