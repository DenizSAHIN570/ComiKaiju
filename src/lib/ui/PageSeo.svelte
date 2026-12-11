<script lang="ts">
  import {
    canonicalUrl,
    previewImage,
    publicPages,
    type PublicPage,
  } from "#lib/seo/site.ts";

  let { path }: { path: PublicPage } = $props();
  const page = $derived(publicPages[path]);
  const url = $derived(canonicalUrl(path));
</script>

<svelte:head>
  <title>{page.title}</title>
  <meta name="description" content={page.description} />
  <link rel="canonical" href={url} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="ComiKaiju" />
  <meta property="og:url" content={url} />
  <meta property="og:title" content={page.title} />
  <meta property="og:description" content={page.description} />
  <meta property="og:image" content={previewImage} />
  <meta property="og:image:alt" content="ComiKaiju app icon" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content={page.title} />
  <meta name="twitter:description" content={page.description} />
  <meta name="twitter:image" content={previewImage} />
  <meta name="twitter:image:alt" content="ComiKaiju app icon" />
</svelte:head>
