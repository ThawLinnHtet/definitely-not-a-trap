import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.thawlinnhtet.definitelynotatrap',
  appName: 'Definitely Not a Trap!',
  webDir: 'dist',
  plugins: {
    SystemBars: { initialViewportFitValueHint: 'cover' },
  },
};

export default config;
