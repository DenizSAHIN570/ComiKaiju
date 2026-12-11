<script lang="ts">
  import { resolve } from "$app/paths";
  import AppBar from "$lib/ui/AppBar.svelte";
  import PageSeo from "$lib/ui/PageSeo.svelte";
  import SiteFooter from "$lib/ui/SiteFooter.svelte";
</script>

<PageSeo path="/faq" />
<AppBar active="faq" showLibrary={false} />

<article class="faq">
  <header>
    <h1>ComiKaiju FAQ</h1>
    <p>
      Find out how to open comic book archives, connect a collection, and keep
      your reading progress.
    </p>
    <a class="reader-link" href={resolve("/")}
      >Open the comic reader <span aria-hidden="true">→</span></a
    >
  </header>

  <nav aria-label="On this page">
    <a href="#opening-comics">Opening comics</a>
    <a href="#comic-library">Comic library</a>
    <a href="#reading-offline">Reading offline</a>
  </nav>

  <section aria-labelledby="opening-comics">
    <h2 id="opening-comics">Opening comics</h2>

    <h3>How do I open a CBZ or CBR file in my browser?</h3>
    <p>
      On <a href={resolve("/")}>Home</a>, choose a comic file or drag an archive
      onto the import area. If you already have a collection, use
      <strong>Add</strong>. A single comic opens in the reader, and selecting
      several adds them to your library.
    </p>

    <h3>What comic book formats does ComiKaiju support?</h3>
    <p>
      ComiKaiju opens CBZ, CBR, ZIP, and RAR archives containing comic page
      images. CBZ is a ZIP archive, and CBR is a RAR archive. Keep page
      filenames numbered in order for the intended reading sequence.
    </p>

    <h3>Can I open a comic from a link?</h3>
    <p>
      Paste a direct archive URL into the link field on Home or in the Add
      panel. The website hosting the file must allow the browser to fetch it. If
      the link opens a webpage or the download is blocked, download the archive
      to your device and add the local file.
    </p>
  </section>

  <section aria-labelledby="comic-library">
    <h2 id="comic-library">Comic library</h2>

    <h3>How do I link my existing comic folder?</h3>
    <p>
      Choose <strong>Link a folder</strong> on Home or
      <strong>Connect folder</strong> in the Library. ComiKaiju scans subfolders and
      shows comic covers and paths while the archives stay in their original locations.
      If your browser offers a session-only folder picker, select the same folder
      again when you return to read.
    </p>

    <h3>Where are my comics and reading progress stored?</h3>
    <p>
      Imported comics are saved in this browser. For linked folders, the browser
      stores the catalog and reading progress, and reads the original archives
      from the folder. You can resume a recent comic from Home.
    </p>

    <h3>How do I back up my reading progress?</h3>
    <p>
      Open the Library and expand <strong>Reading progress backup</strong> to export
      a file. To restore it, choose that backup in the Library. Keep your comic archives
      handy so you can reopen the matching books after restoring.
    </p>
  </section>

  <section aria-labelledby="reading-offline">
    <h2 id="reading-offline">Reading offline</h2>

    <h3>Can I read comics without an internet connection?</h3>
    <p>
      Visit ComiKaiju online first so your browser can cache the app. Comics
      imported into the library can then be read offline. Linked comics remain
      readable offline while the files are available and the browser has access
      to the folder.
    </p>

    <h3>Can I read two comic pages side by side?</h3>
    <p>
      Choose <strong>Double page</strong> in the reader's <strong>Page layout</strong>
      menu. On phones, open <strong>View</strong> first. You can also choose
      <strong>Single page</strong> or switch to <strong>Scroll mode</strong> for
      continuous reading.
    </p>
  </section>
</article>

<SiteFooter />

<style>
  .faq {
    width: min(100% - 2.5rem, 45rem);
    margin: 0 auto;
    padding: clamp(2rem, 8vw, 5rem) 0;
    line-height: 1.65;
    overflow-wrap: break-word;
  }

  header {
    margin-bottom: 2rem;
  }

  h1,
  h2,
  h3 {
    line-height: 1.25;
  }

  h1 {
    margin: 0 0 0.75rem;
    font-size: clamp(2.25rem, 7vw, 4rem);
    font-weight: 750;
    letter-spacing: -0.04em;
  }

  header p {
    font-size: 1.15rem;
    max-width: 37rem;
  }

  .reader-link {
    display: inline-block;
    padding: 0.5rem 0;
    font-weight: 700;
  }

  nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1.4rem;
    padding: 0.8rem 0;
    border-block: 1px solid var(--color-border);
  }

  a {
    color: var(--color-text-main);
    text-decoration: underline;
    text-underline-offset: 0.18em;
  }

  section {
    margin-top: 2.8rem;
  }

  h2 {
    margin: 0 0 1rem;
    font-size: 1.6rem;
    font-weight: 700;
  }

  h3 {
    margin: 1.25rem 0 0.3rem;
    font-size: 1.1rem;
    font-weight: 650;
  }

  p {
    margin: 0 0 0.9rem;
    color: var(--color-text-secondary);
  }
</style>
