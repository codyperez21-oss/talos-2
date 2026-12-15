/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_DEMO?: string
}

interface Window {
  __talosReset?: () => Promise<void>
}
