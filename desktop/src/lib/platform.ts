/** True inside the Tauri app (desktop or iOS). False in a normal browser. */
export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** True when span runs as the web app. */
export const isWeb = (): boolean => !isTauri();
