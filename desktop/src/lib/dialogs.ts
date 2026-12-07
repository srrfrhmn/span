import { confirm } from "@tauri-apps/plugin-dialog";
import { isTauri } from "./platform";

/** Asks a yes or no question: a native dialog in the app, the browser's dialog on the web. */
export async function ask(
  message: string,
  options: { title: string; kind?: "info" | "warning" | "error" },
): Promise<boolean> {
  if (isTauri()) return confirm(message, options);
  return window.confirm(message);
}

/** Web app: saves text as a file through the browser's download. */
export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Web app: lets the user pick a JSON file and returns its text, or null. */
export function pickTextFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}
