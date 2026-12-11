<script lang="ts">
	import '../app.css';
	import '#lib/theme/fonts.ts';
	import { onMount, type Snippet } from 'svelte';
	import {
		error,
		clearError,
		isLoading,
		loadingMessage,
		downloadProgress,
		setError
	} from '#lib/store/session.ts';
	import { formatBytes } from '#lib/utils/format.ts';
	import { themeStore } from '#lib/theme/themeStore.ts';
	import { readerSettings } from '#lib/reader/readerSettings.ts';
	import { logger } from '#lib/services/logger.ts';
	import { initShortcuts } from '#lib/services/keyboardShortcuts.ts';
	import ImportReport from '#lib/ui/ImportReport.svelte';
	import { dev } from '$app/env';
	import { page } from '$app/state';
	import { publicPages } from '#lib/seo/site.ts';

	let { children }: { children: Snippet } = $props();

	onMount(() => {
		// Initialize services
		void themeStore
			.init()
			.catch((err) => logger.error('ThemeStore', 'Failed to initialize theme', err));
		void readerSettings
			.init()
			.catch((err) => logger.error('ReaderSettings', 'Failed to load reader defaults', err));
		initShortcuts();

		// Register Service Worker for offline support (Production only)
		if (!dev && 'serviceWorker' in navigator) {
			navigator.serviceWorker
				.register('/service-worker.js', {
					type: 'module'
				})
				.then((registration) => {
					logger.info('PWA', 'Service Worker registered', { scope: registration.scope });
				})
				.catch((error) => {
					logger.error('PWA', 'Service Worker registration failed', error);
				});
		}

		// Global Error Handlers
		window.onerror = (msg, url, lineNo, columnNo, err) => {
			const errorMessage = typeof msg === 'string' ? msg : 'An unexpected error occurred';
			logger.error('Global', errorMessage, { url, lineNo, columnNo, err });
			setError(errorMessage, 'critical');
			return false;
		};

		window.onunhandledrejection = (event) => {
			const reason = event.reason;
			const msg = reason instanceof Error ? reason.message : String(reason);
			logger.error('Global', `Unhandled Rejection: ${msg}`, reason);
			setError(`Unhandled Error: ${msg}`, 'error');
		};

		// Track mouse usage for accessibility
		function handleMouseDown() {
			document.body.classList.add('mouse-user');
		}
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === 'Tab') {
				document.body.classList.remove('mouse-user');
			}
		}

		document.addEventListener('mousedown', handleMouseDown);
		document.addEventListener('keydown', handleKeyDown);

		return () => {
			document.removeEventListener('mousedown', handleMouseDown);
			document.removeEventListener('keydown', handleKeyDown);
			window.onerror = null;
			window.onunhandledrejection = null;
		};
	});

	// Auto-clear non-critical errors
	$effect(() => {
		if (!$error || $error.severity === 'critical') return;
		const timer = setTimeout(clearError, 10000);
		return () => clearTimeout(timer);
	});
</script>

<svelte:head>
	{#if !page.route.id || !Object.hasOwn(publicPages, page.route.id)}
		<meta name="robots" content="noindex" />
	{/if}
</svelte:head>

<main>
	{@render children()}
</main>

<ImportReport />

{#if $isLoading}
	<div class="loading-overlay" role="status" aria-label="Loading">
		<div class="loading-content bg-bg-surface text-text-main">
			<div class="loading-spinner border-border border-t-primary"></div>
			<p>{$loadingMessage || 'Loading...'}</p>
			{#if $downloadProgress}
				{#if $downloadProgress.total}
					<div class="download-progress-bar">
						<div
							class="download-progress-fill"
							style="width: {Math.min(
								100,
								Math.round(($downloadProgress.loaded / $downloadProgress.total) * 100)
							)}%"
						></div>
					</div>
					<p class="download-progress-label">
						{Math.min(100, Math.round(($downloadProgress.loaded / $downloadProgress.total) * 100))}%
					</p>
				{:else}
					<div class="download-progress-bar indefinite">
						<div class="download-progress-fill"></div>
					</div>
					<p class="download-progress-label">{formatBytes($downloadProgress.loaded)} downloaded</p>
				{/if}
			{/if}
		</div>
	</div>
{/if}

{#if $error}
	<div class="global-error {$error.severity}" role="alert">
		<div class="error-content">
			<span class="error-icon">
				{#if $error.severity === 'critical'}🛑
				{:else if $error.severity === 'warning'}⚠️
				{:else if $error.severity === 'info'}ℹ️
				{:else}❌{/if}
			</span>
			<div class="error-details">
				<span class="error-message">{$error.message}</span>
				{#if $error.code}
					<span class="error-code">Code: {$error.code}</span>
				{/if}
			</div>
			<button class="error-dismiss" onclick={clearError} aria-label="Dismiss">✕</button>
		</div>
	</div>
{/if}

<style>
	/* Flex column so pages can push their footer to the bottom on short content. */
	main {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-height: 100dvh;
		background-color: var(--color-bg-main);
		color: var(--color-text-main);
	}

	/* Keep page sections at their natural height instead of squashing to fit. */
	main > :global(*) {
		flex-shrink: 0;
	}

	.loading-overlay {
		position: fixed;
		top: 0;
		left: 0;
		width: 100vw;
		height: 100vh;
		background: color-mix(in srgb, var(--color-text-main) 55%, transparent);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 9999;
		backdrop-filter: blur(2px);
	}

	.loading-content {
		text-align: center;
		padding: 2rem;
		border-radius: var(--radius);
		box-shadow:
			0 10px 25px -5px color-mix(in srgb, var(--color-text-main) 10%, transparent),
			0 8px 10px -6px color-mix(in srgb, var(--color-text-main) 10%, transparent);
		min-width: 200px;
		background-color: var(--color-bg-surface);
		color: var(--color-text-main);
	}

	.loading-spinner {
		width: 40px;
		height: 40px;
		border: 4px solid var(--color-border);
		border-top: 4px solid var(--color-primary);
		border-radius: 50%;
		animation: spin 1s linear infinite;
		margin: 0 auto 1rem;
	}

	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}

	.download-progress-bar {
		width: 100%;
		height: 6px;
		background-color: var(--color-border);
		border-radius: var(--radius);
		overflow: hidden;
		margin-top: 0.75rem;
	}

	.download-progress-fill {
		height: 100%;
		background-color: var(--color-primary);
		transition: width 0.2s ease;
	}

	.download-progress-bar.indefinite .download-progress-fill {
		width: 40%;
		animation: download-indefinite 1.2s ease-in-out infinite;
	}

	@keyframes download-indefinite {
		0% {
			transform: translateX(-100%);
		}
		100% {
			transform: translateX(250%);
		}
	}

	.download-progress-label {
		margin: 0.5rem 0 0;
		font-size: var(--font-size-small);
		color: var(--color-text-main);
	}

	.global-error {
		position: fixed;
		top: 1rem;
		right: 1rem;
		z-index: 10000;
		width: 90%;
		max-width: 400px;
		border-radius: var(--radius);
		box-shadow: 0 4px 6px color-mix(in srgb, var(--color-text-main) 10%, transparent);
		animation: slideIn 0.3s ease-out;
		overflow: hidden;
	}

	.global-error.critical {
		background: color-mix(in srgb, var(--color-status-error) 78%, transparent);
		color: var(--color-bg-main);
	}
	.global-error.error {
		background: var(--color-status-error);
		color: var(--color-bg-main);
	}
	.global-error.warning {
		background: var(--color-status-warning);
		color: var(--color-bg-main);
	}
	.global-error.info {
		background: var(--color-primary);
		color: var(--color-bg-main);
	}

	@keyframes slideIn {
		from {
			transform: translateX(100%);
			opacity: 0;
		}
		to {
			transform: translateX(0);
			opacity: 1;
		}
	}

	.error-content {
		display: flex;
		align-items: flex-start;
		padding: 1rem;
		gap: 0.75rem;
	}

	.error-details {
		flex: 1;
		display: flex;
		flex-direction: column;
	}

	.error-code {
		font-size: var(--font-size-caption);
		opacity: 0.8;
		margin-top: 0.25rem;
	}

	.error-dismiss {
		background: none;
		border: none;
		color: currentColor;
		font-size: 1.25rem;
		cursor: pointer;
		padding: 0;
		line-height: 1;
		opacity: 0.7;
	}

	.error-dismiss:hover {
		opacity: 1;
	}
</style>
