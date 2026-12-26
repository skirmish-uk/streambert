import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

// `vite build --mode android`: adds the Electron stand-in and exports the ad
// block list from index.js so both platforms share one list.
const androidPlugin = () => ({
  name: "streambert-android",
  buildStart() {
    const list = readFileSync("index.js", "utf8")
      .match(/const BLOCKED_HOSTS = \[([\s\S]*?)\n\];/)?.[1]
      .match(/"\*:\/\/[^"]+\*"/g)
      ?.map((p) => p.slice(5, -2));
    if (!list?.length) throw new Error("BLOCKED_HOSTS not found in index.js");
    this.emitFile({
      type: "asset",
      fileName: "blocked-hosts.txt",
      source: list.join("\n"),
    });
    this.emitFile({
      type: "asset",
      fileName: "android-bridge.js",
      source: readFileSync("src/android/bridge.js", "utf8"),
    });
  },
  transformIndexHtml: () => [
    {
      tag: "script",
      attrs: { src: "./android-bridge.js" },
      injectTo: "head-prepend",
    },
  ],
});

export default defineConfig(({ mode }) => {
  const isAndroid = mode === "android";
  const isDist = isAndroid || process.env.ELECTRON_DIST === "1";
  return {
    plugins: [react(), isAndroid && androidPlugin()],
    define: {
      __ANDROID_UPDATE_REPO__: JSON.stringify(
        process.env.ANDROID_UPDATE_REPO || "skirmish-uk/streambert",
      ),
    },
    base: "./",
    build: {
      outDir: isAndroid ? "dist-android" : "dist",
      minify: "terser",
      terserOptions: {
        compress: {
          drop_console: isDist,
          drop_debugger: isDist,
        },
      },
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            settings: ["./src/pages/SettingsPage"],
            movie: ["./src/pages/MoviePage"],
            tv: ["./src/pages/TVPage"],
            downloads: ["./src/pages/DownloadsPage"],
          },
        },
      },
    },
  };
});
