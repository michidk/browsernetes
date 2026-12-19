import { dependencies } from "../package.json";
export const unkernelPath = `/vendor/unkernel/${dependencies.unkernel}`;
export const kernelPath = `${unkernelPath}/unkernel.wasm`;
