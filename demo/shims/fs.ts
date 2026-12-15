export function existsSync(): boolean {
  return false
}

export function readFileSync(): string {
  throw new Error('demo_readonly')
}

export function writeFileSync(): void {
  throw new Error('demo_readonly')
}

export function mkdirSync(): void {
  return undefined
}
