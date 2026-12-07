import * as tauri from "@tauri-apps/plugin-notification";
import { web } from "./platform";

/** Notifications: the Tauri plugin in the app, the browser's Notification API on the web. */
const browser = typeof Notification === "undefined" ? null : Notification;

export async function isPermissionGranted(): Promise<boolean> {
  return web ? browser?.permission === "granted" : tauri.isPermissionGranted();
}

export async function requestPermission(): Promise<NotificationPermission> {
  if (!web) return tauri.requestPermission();
  return browser ? browser.requestPermission() : "denied";
}

export function sendNotification(options: { title: string; body: string }): void {
  if (!web) tauri.sendNotification(options);
  else if (browser?.permission === "granted")
    new browser(options.title, { body: options.body, icon: "span.png" });
}
