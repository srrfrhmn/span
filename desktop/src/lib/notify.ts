import * as tauri from "@tauri-apps/plugin-notification";
import { isTauri } from "./platform";

/**
 * Notifications through the Tauri plugin in the app, and through the
 * browser's Notification API in the web app.
 */
const browser = () => (typeof Notification === "undefined" ? null : Notification);

export async function isPermissionGranted(): Promise<boolean> {
  if (isTauri()) return tauri.isPermissionGranted();
  return browser()?.permission === "granted";
}

export async function requestPermission(): Promise<NotificationPermission> {
  if (isTauri()) return tauri.requestPermission();
  const api = browser();
  if (!api) return "denied";
  return api.requestPermission();
}

export function sendNotification(options: { title: string; body: string }): void {
  if (isTauri()) {
    tauri.sendNotification(options);
    return;
  }
  const api = browser();
  if (api?.permission === "granted") new api(options.title, { body: options.body, icon: "span.png" });
}
