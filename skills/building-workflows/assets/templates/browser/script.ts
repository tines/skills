import { launchBrowser } from "./browser";

const browser = await launchBrowser();
try {
  const page = browser.pages()[0]!;
  await page.goto("about:blank");
  console.log("TODO");
} finally {
  await browser.close();
}
