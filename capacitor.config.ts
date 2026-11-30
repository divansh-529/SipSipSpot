import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.sipsipspot.app',
  appName: 'Sip Sip Spot',
  webDir: 'dist',
  android: { allowMixedContent: false },
}

export default config
