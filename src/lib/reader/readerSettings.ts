import { writable, get } from 'svelte/store';
import { browser } from '$app/env';
import { comicStorage } from '#lib/storage/comicStorage.ts';
import { viewSettings } from '#lib/store/session.ts';
import type { PageLayout } from './pageLayout';

export type ReadingMode = 'horizontal' | 'vertical';
export type ReadingDirection = 'ltr' | 'rtl';
export type FitMode = 'fit-width' | 'fit-height' | 'original';

/** Global reader defaults, persisted in IndexedDB and applied to viewSettings. */
export interface ReaderDefaults {
	readingMode: ReadingMode;
	readingDirection: ReadingDirection;
	fitMode: FitMode;
	pageLayout: PageLayout;
}

const KEY = 'readerDefaults';

const DEFAULTS: ReaderDefaults = {
	readingMode: 'horizontal',
	readingDirection: 'ltr',
	fitMode: 'fit-width',
	pageLayout: 'single'
};

function createReaderSettings() {
	const store = writable<ReaderDefaults>(DEFAULTS);
	let initialization: Promise<void> | undefined;

	return {
		subscribe: store.subscribe,
		init() {
			if (!browser) return Promise.resolve();
			initialization ??= comicStorage.getSetting<Partial<ReaderDefaults>>(KEY).then(
				(saved) => {
					const merged = { ...DEFAULTS, ...(saved ?? {}) };
					store.set(merged);
					viewSettings.update((s) => ({ ...s, ...merged }));
				},
				(error) => {
					initialization = undefined;
					throw error;
				}
			);
			return initialization;
		},
		/** Update one or more defaults: persist, update the store, and apply live. */
		update(partial: Partial<ReaderDefaults>) {
			const merged = { ...get(store), ...partial };
			store.set(merged);
			viewSettings.update((s) => ({ ...s, ...partial }));
			if (browser) void comicStorage.saveSetting(KEY, merged);
		}
	};
}

export const readerSettings = createReaderSettings();
