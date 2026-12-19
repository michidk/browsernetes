import { sitePath } from "./site-path.ts";
import { dependencies } from "../package.json";
export const unkernelPath = sitePath(
  `/vendor/unkernel/${dependencies.unkernel}`,
);
export const kernelPath = `${unkernelPath}/unkernel.wasm`;
