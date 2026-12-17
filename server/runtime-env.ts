const overrides = new Map<string, string>()

type DenoEnv = { env: { get(name: string): string | undefined } }

function denoEnv(): DenoEnv['env'] | null {
  const deno = (globalThis as { Deno?: DenoEnv }).Deno
  return typeof deno?.env?.get === 'function' ? deno.env : null
}

export function readRuntimeEnv(name: string): string | undefined {
  if (overrides.has(name)) return overrides.get(name)
  const deno = denoEnv()
  if (deno) {
    try {
      const value = deno.get(name)
      if (value != null && value !== '') return value
    } catch {
      // A read-only edge env still allows get(); fall through if it does not.
    }
  }
  const value = process.env[name]
  return value == null || value === '' ? undefined : value
}

export function setRuntimeOverride(name: string, value: string): void {
  overrides.set(name, value)
}

export function clearRuntimeOverrides(): void {
  overrides.clear()
}

export const REQUIRED_RUNTIME_SECRETS = [
  'DATABASE_URL',
  'TOKEN_ENCRYPTION_KEY',
  'APP_URL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'TICK_SECRET',
] as const

export function missingRuntimeSecrets(): string[] {
  return REQUIRED_RUNTIME_SECRETS.filter((name) => !readRuntimeEnv(name))
}
