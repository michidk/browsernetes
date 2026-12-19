export const basePath = process.env.BROWSER_BASE_PATH ?? "/";
export const sitePath = (path: string) => basePath + path.replace(/^\//, "");
