export function ok(value: unknown, message?: string): void {
  if (!value) throw new Error(message ?? 'assert')
}

export function strictEqual(left: unknown, right: unknown): void {
  if (left !== right) throw new Error('assert')
}

export default { ok, strictEqual }
