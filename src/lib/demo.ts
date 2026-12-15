export function resetDemo(): void {
  const reset = window.__talosReset
  if (reset) void reset()
}
