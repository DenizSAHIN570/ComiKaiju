[![Netlify Status](https://api.netlify.com/api/v1/badges/5459d454-7f89-4ff9-aace-36678ab62782/deploy-status)](https://app.netlify.com/projects/comikaiju/deploys)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![code style: prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg?style=flat-square)](https://github.com/prettier/prettier)
![Built with Svelte](https://img.shields.io/badge/Svelte-4E4E55?style=for-the-badge&logo=svelte&logoColor=FF3E00)
![Powered by Vite](https://img.shields.io/badge/Vite-B73BFE?style=for-the-badge&logo=vite&logoColor=FFD62E)
![ESLint](https://img.shields.io/badge/ESLint-4B32C3?style=for-the-badge&logo=eslint&logoColor=white)

<!-- Replace <OWNER> and <REPO_NAME> with your GitHub username and repository name -->

[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/DenizSAHIN570/OnlineComicReader/badge)](https://securityscorecards.dev/viewer/?uri=github.com/DenizSAHIN570/OnlineComicReader)

# ComiKaiju

ComiKaiju is a SvelteKit application for reading CBZ/CBR comics directly in your browser. It uses client-side web workers to quickly extract archives, allowing you to read your comics offline. Your library and reading progress are stored locally in your browser using IndexedDB.

This application does not host or distribute any comic book files. Users are solely responsible for the content they choose to open.

> [!NOTE]
> This is a pilot project to experiment with AI and see if it's viable to create at least semi-AI managed project reliably, hence it includes almost exclusively AI code, as well as AI automations.

## Features

See the [full feature list](docs/features.md).

- **Client-Side Archive Processing**: Extracts `.cbz`, `.zip`, `.cbr`, and `.rar` files directly in the browser.
- **Offline Library**: Stores comic files, metadata, and reading progress in IndexedDB for offline access.
- **Linked Folders**: Browse and search existing collections, including nested folders, with archives read directly from the selected folder.
- **Immersive Viewer**: A full-screen viewer with zoom, pan, and navigation controls that auto-hide.
- **Progress Tracking**: Automatically saves your current page and reading progress.
- **Progress Backup**: Export your reading position from the Library and restore it in another browser profile. Open the same archive to resume from the saved page.
- **PWA Support**: Installable as a Progressive Web App for a native-like experience.
- **Image Filters**: Apply filters to pages like monochrome, vintage, etc.
- **Theming**: Light and Dark mode support.

## Key Technologies

- **Framework**: SvelteKit
- **Language**: TypeScript
- **Styling**: TailwindCSS
- **Archive Handling**: `libarchive.js`
- **Storage**: IndexedDB

## Project Structure

```
src/
├── lib/
│   ├── archive/        # Handles archive extraction using libarchive.js
│   ├── services/       # Core business logic
│   ├── storage/        # Manages IndexedDB for storing comic files and metadata
│   ├── store/          # Svelte stores for managing session state
│   └── ui/             # Reusable UI components like the Viewer
├── routes/
│   ├── +page.svelte    # Home page with file uploader and recent comics
│   ├── reader/         # The main comic reading interface
│   └── library/        # View and manage all stored comics
└── types/              # TypeScript interfaces for the application
```

## Getting Started

Use Node.js 22.22.2 or later on the 22.x line, or Node.js 24.15.0 or later on the 24.x line. The project’s `.nvmrc` selects Node.js 22.

First, install the dependencies:

```bash
npm install
```

Then, start the development server:

```bash.
npm run dev
```

Open your browser and navigate to `http://localhost:5173`. Add comics by dropping them onto the import area or choosing files. Selecting one comic opens it immediately. Selecting several adds them to your library and shows the result for each file.

## Connect an existing collection

Choose **Link a folder** on Home or **Connect folder** in the Library. Select your main comics folder, such as `Comics`, and browse into subfolders such as `Marvel/Avengers`. The Library indexes comic names, relative paths, and cover thumbnails in your browser, and search matches names and paths. The archives stay in your folder and ComiKaiju reads them when you open a comic.

Browsers with the persistent folder picker can remember the folder on HTTPS or localhost and may ask you to reconnect later. In Brave and other browsers using the session picker, select the folder again after reloading to read its files. The indexed titles, covers, and reading progress stay available between sessions. On desktop, supported browsers also let you drop the folder on Home.

## Building for Production

To create a production version of the app, run:

```bash
npm run build
```

This will create a `build/` directory with the static files needed for deployment.

### Search discovery

The build prerenders Home and the [FAQ](https://www.comikaiju.com/faq) as HTML and generates `/sitemap.xml` and `/robots.txt`. Update `publicPages` in `src/lib/seo/site.ts` when adding a public page to keep its search metadata and sitemap entry in sync. The reader, library, and settings are excluded from indexing.

The production canonical origin is `https://www.comikaiju.com`. Set `VITE_SITE_URL` to your full HTTP(S) origin before building for a different public domain. After deployment, submit the absolute sitemap URL for that domain in [Google Search Console](https://search.google.com/search-console/).
