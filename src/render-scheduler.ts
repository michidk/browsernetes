export function coalesceRenders(
  render: () => void,
  schedule: (callback: () => void) => void,
) {
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    schedule(() => {
      pending = false;
      render();
    });
  };
}
