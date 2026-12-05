import type { CapacitorConfig } from '@capacitor/cli';

// The jukebox is a plain-HTTP service on the LAN. Android must allow cleartext
// or the WebView cannot call http://192.168.x.y. There is no public certificate.
const config: CapacitorConfig = {
  appId: 'com.hrvatko.jukebox',
  appName: 'Hrvatko Jukebox',
  webDir: '../web/dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
