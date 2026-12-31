import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { migrationSql } from './migrationSql.ts'

export function loadMigrationSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0000_marvelous_princess_powerful.sql', import.meta.url)),
    'server/migrations/0000_marvelous_princess_powerful.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  return migrationSql
}

export function loadClinicOrdersSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0003_clinic_orders.sql', import.meta.url)),
    'server/migrations/0003_clinic_orders.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing clinic order migration')
}

export function loadPracticeDeskSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0004_practice_desk.sql', import.meta.url)),
    'server/migrations/0004_practice_desk.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing practice desk migration')
}

export function loadOutreachClinicsSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0005_outreach_clinics.sql', import.meta.url)),
    'server/migrations/0005_outreach_clinics.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing outreach clinics migration')
}

export function loadTodayWatchesSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0006_today_watches.sql', import.meta.url)),
    'server/migrations/0006_today_watches.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing today watches migration')
}

export function loadTalos1MigrationFieldsSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0007_talos1_migration_fields.sql', import.meta.url)),
    'server/migrations/0007_talos1_migration_fields.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing Talos 1 migration fields')
}

export function loadRememberedDevicesSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0008_remembered_devices.sql', import.meta.url)),
    'server/migrations/0008_remembered_devices.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing remembered devices migration')
}

export function loadParityGapsSql(): string {
  const candidates = [
    fileURLToPath(new URL('./migrations/0009_parity_gaps.sql', import.meta.url)),
    'server/migrations/0009_parity_gaps.sql',
  ]
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error('Missing parity gaps migration')
}

export function splitSql(sqlText: string): string[] {
  return sqlText
    .split(/--> statement-breakpoint/g)
    .map((part) => part.trim())
    .filter((part) => part.replace(/--.*$/gm, '').trim().length > 0)
}
