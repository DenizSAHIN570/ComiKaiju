<script lang="ts">
  import { resolve } from "$app/paths";

  const year = new Date().getFullYear();
</script>

<footer>
  <nav aria-label="Help">
    <a href={resolve("/faq")}>Comic reader FAQ</a>
  </nav>
  <div class="cp">© {year} ComiKaiju. Built for readers.</div>
  <div class="pw">
    Powered by
    <a href="https://svelte.dev" target="_blank" rel="noopener noreferrer">Svelte</a>
    .
  </div>
</footer>

<style>
  footer {
    /* Sticky-footer: fills the gap when the page is shorter than the viewport. */
    margin-top: auto;
    padding: 26px 30px 20px;
    border-top: 1px solid var(--color-border);
    text-align: center;
    color: var(--color-text-muted);
  }

  .cp {
    font-size: 0.8rem;
  }

  nav {
    margin-bottom: 10px;
    font-size: 0.85rem;
  }

  nav a {
    color: var(--color-text-main);
    text-underline-offset: 0.2em;
  }

  .pw {
    margin-top: 6px;
    font-size: 0.72rem;
    opacity: 0.8;
  }

  .pw a {
    color: var(--color-primary);
    text-decoration: none;
  }
</style>
