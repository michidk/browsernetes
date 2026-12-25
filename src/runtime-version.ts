import { dependencies } from "../package.json";

// Change the URL when package patches change so cached SDK modules stay coherent.
export const runtimeVersion = `${dependencies.unkernel}-browsernetes.1`;
