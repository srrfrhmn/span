/** True in a browser (the web app). False inside the Tauri app on desktop or iOS. */
export const web = typeof window === "undefined" || !("__TAURI_INTERNALS__" in window);
