import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      adapter: adapter({ pages: "build", assets: "build", strict: true }),
      preprocess: vitePreprocess(),
      // The layout registers the worker in production to avoid caching dev builds.
      serviceWorker: { register: false },
    }),
  ],
  optimizeDeps: {
    include: ["libarchive.js"],
  },
  worker: {
    format: "es",
  },
});
