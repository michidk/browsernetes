import { sitePath } from "./site-path.ts";
import { runtimeVersion } from "./runtime-version.ts";
export const unkernelPath = sitePath(`/vendor/unkernel/${runtimeVersion}`);
export const kernelPath = `${unkernelPath}/unkernel.wasm`;
