/// <reference types="vite/client" />

declare const __APP_VERSION__: string
declare const __VERSION_CODE__: number
declare const __PUSH__: boolean

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_SITE_URL?: string
}
