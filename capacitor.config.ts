/**
 * Capacitor configuration template for wrapping Prismbreak as a native iOS/Android app.
 * Build web assets first (`bun run build`), then run `npx cap sync`.
 */
const capacitorConfig = {
  appId: 'com.prismbreak.game',
  appName: 'Prismbreak',
  webDir: 'dist',
  backgroundColor: '#060913',
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
  },
  android: {
    backgroundColor: '#060913',
    allowMixedContent: false,
  },
};

export default capacitorConfig;
