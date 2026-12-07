/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Web app: the Firebase web config as JSON. Without it, sync is off. */
  readonly VITE_FIREBASE_CONFIG?: string;
}
