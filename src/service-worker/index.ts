import { version } from "$app/env";
import { assets, immutable, prerendered } from "$app/manifest";
import { self } from "$app/service-worker";

// Create a unique cache name for this deployment
const CACHE_NAME = `cache-${version}`;

const APP_SHELL = self.registration.scope;
const ASSETS = [...immutable, ...assets, ...prerendered].map(
  ({ path }) => new URL(path, APP_SHELL).href,
);

self.addEventListener("install", (event) => {
  // Create a new cache and add all files to it
  async function addFilesToCache() {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS);
    await self.skipWaiting();
  }

  event.waitUntil(addFilesToCache());
});

self.addEventListener("activate", (event) => {
  // Remove previous cached data from disk
  async function deleteOldCaches() {
    for (const key of await caches.keys()) {
      if (key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
  }

  event.waitUntil(deleteOldCaches());
});

self.addEventListener("fetch", (event) => {
  // ignore POST requests etc
  if (event.request.method !== "GET") return;

  async function respond() {
    const cache = await caches.open(CACHE_NAME);

    // Try to serve from cache first
    const response = await cache.match(event.request);

    if (response) {
      return response;
    }

    // Fallback to network.
    try {
      const networkResponse = await fetch(event.request);

      if (networkResponse.status === 200) {
        event.waitUntil(cache.put(event.request, networkResponse.clone()).catch(() => {}));
      }

      return networkResponse;
    } catch (err) {
      // Offline with nothing cached for this exact request. A navigation to a
      // route we haven't stored still has to boot the app, so fall back to the
      // cached app shell; the client router takes it from there.
      if (event.request.mode === "navigate") {
        const shell = await cache.match(APP_SHELL);
        if (shell) return shell;
      }

      throw err;
    }
  }

  event.respondWith(respond());
});
