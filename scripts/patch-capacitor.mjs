// Capacitor supports Android 8+, but Fire OS 6 (older Fire TV Sticks) is
// Android 7.1. One startup call is missing there; use its androidx equivalent.
import { readFileSync, writeFileSync } from "node:fs";

const file =
  "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/Bridge.java";
const before = "= WebView.getCurrentWebViewPackage();";
const after =
  "= androidx.webkit.WebViewCompat.getCurrentWebViewPackage(getContext());";

const source = readFileSync(file, "utf8");
if (!source.includes(after)) {
  if (!source.includes(before))
    throw new Error(`Capacitor changed: update ${import.meta.url}`);
  writeFileSync(file, source.replace(before, after));
}
