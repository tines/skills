import { chromium } from "patchright";

export function launchBrowser() {
  return chromium.launchPersistentContext("", {
    executablePath: "/usr/bin/chromium",
    headless: true,
    viewport: null,
  });
}
