export function fileURLToPath(value: string | URL): string {
  const text = String(value)
  if (text.startsWith('file://')) return decodeURIComponent(text.slice(7))
  return text
}
