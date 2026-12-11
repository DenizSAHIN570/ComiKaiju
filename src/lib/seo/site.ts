// The deployed apex domain redirects to the www host.
const siteOrigin = new URL(
  import.meta.env.VITE_SITE_URL || "https://www.comikaiju.com",
);
if (
  !["http:", "https:"].includes(siteOrigin.protocol) ||
  siteOrigin.username ||
  siteOrigin.password ||
  siteOrigin.pathname !== "/" ||
  siteOrigin.search ||
  siteOrigin.hash
) {
  throw new Error(
    "VITE_SITE_URL must be an HTTP(S) origin without a path, query, or fragment.",
  );
}

// List public pages here to use the same URLs in the HTML and sitemap.
export const publicPages = {
  "/": {
    title: "ComiKaiju | CBZ and CBR Comic Reader",
    description:
      "Open CBZ, CBR, ZIP, and RAR comics in your browser. Organize a local library, save your reading progress, and read offline with ComiKaiju.",
  },
  "/faq": {
    title: "ComiKaiju FAQ | Comic Files, Offline Reading & Libraries",
    description:
      "Learn how to open CBZ and CBR comics, link an existing folder, read offline, and back up reading progress with ComiKaiju.",
  },
} as const;

export type PublicPage = keyof typeof publicPages;

export function canonicalUrl(path: `/${string}`): string {
  return new URL(path, siteOrigin).href;
}

export const previewImage = canonicalUrl("/icon-512.png");
