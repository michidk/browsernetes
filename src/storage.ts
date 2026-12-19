/** Delete only this application's abandoned ephemeral disks, never unkernel's user disk. */
export async function cleanAbandonedDisks() {
  if (!navigator.locks || !indexedDB.databases) return;
  const databases = await indexedDB.databases();
  for (const db of databases) {
    const match = /^kwdisk:browser-kube-([0-9a-f-]{36})-[0-5]-v1$/.exec(
      db.name ?? "",
    );
    if (!match || !db.name) continue;
    const name = db.name;
    await navigator.locks.request(
      `browser-kube-session-${match[1]}`,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) return;
        await new Promise<void>((resolve, reject) => {
          const r = indexedDB.deleteDatabase(name);
          r.onsuccess = () => resolve();
          r.onerror = () => reject(r.error);
          r.onblocked = () => resolve();
        });
      },
    );
  }
}
export async function holdSession(session: string) {
  const acquired = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const held = navigator.locks.request(
    `browser-kube-session-${session}`,
    async () => {
      acquired.resolve();
      await release.promise;
    },
  );
  await acquired.promise;
  return async () => {
    release.resolve();
    await held;
  };
}
