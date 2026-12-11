// IndexedDB Storage Manager for Comic Files & Metadata
// Unified storage for file blobs, metadata, and reading progress

import type {
	ComicBook,
	FileSystemItem,
	BlobRecord,
	LinkedComic,
	LinkedComicSource
} from '../../types/comic.js';
import type { FilterConfig } from '../../types/filterConfig.js';
import { calculateHash } from '../utils/hash.js';
import { renamedFileName, titleFromFileName } from '../utils/format.js';
import { logger } from '../services/logger.js';
import { linkedReadingHistory } from './linkedHistory.js';
import { latestProgress, readingTimestamp, type ReadingProgressEntry } from './progressBackup.js';

type LibraryComic = FileSystemItem & { metadata?: ComicBook };
type BookmarkRecord = { pages: number[]; title?: string };

export interface BookmarkedComic extends BookmarkRecord {
	archiveHash: string;
	thumbnail?: string;
	thumbnailVersion?: number;
	imported?: FileSystemItem;
	linkedSource?: LinkedComicSource;
}

const BOOKMARK_PREFIX = 'readerBookmarks:';

function readBookmarkRecord(record: BookmarkRecord | number[] | undefined): BookmarkRecord {
	return Array.isArray(record) ? { pages: record } : (record ?? { pages: [] });
}

class ComicStorageManager {
	private dbName = 'ComicReaderFilesDB';
	private dbVersion = 6;

	// Stores
	private storeName = 'comicFiles'; // Legacy
	private itemsStoreName = 'items';
	private blobsStoreName = 'blobs';
	private pagesStoreName = 'comicPages';
	private metadataStoreName = 'comicMetadata';
	private linkedStoreName = 'linkedComics';
	private settingsStoreName = 'settings';
	private pendingProgressKey = 'pendingReadingProgress';

	private db: IDBDatabase | null = null;
	private initPromise: Promise<void> | null = null;

	async init(): Promise<void> {
		if (this.db) return;
		if (this.initPromise) return this.initPromise;

		this.initPromise = (async () => {
			const database = await new Promise<IDBDatabase>((resolve, reject) => {
				const request = indexedDB.open(this.dbName, this.dbVersion);

				request.onerror = () => reject(new Error('Failed to open database'));

				request.onsuccess = () => resolve(request.result);

				request.onupgradeneeded = (event) => {
					const db = (event.target as IDBOpenDBRequest).result;
					const tx = (event.target as IDBOpenDBRequest).transaction!;

					// Legacy store (keep for now or migrate if needed)
					if (!db.objectStoreNames.contains(this.storeName)) {
						db.createObjectStore(this.storeName, { keyPath: 'id' });
					}

					// Metadata & Cache
					if (!db.objectStoreNames.contains(this.metadataStoreName)) {
						const metadataStore = db.createObjectStore(this.metadataStoreName, {
							keyPath: 'id'
						});
						metadataStore.createIndex('lastRead', 'lastRead', {
							unique: false
						});
					}
					if (!db.objectStoreNames.contains(this.pagesStoreName)) {
						const pagesStore = db.createObjectStore(this.pagesStoreName, {
							keyPath: 'key'
						});
						pagesStore.createIndex('comicId', 'comicId', { unique: false });
					}

					// Settings Store
					if (!db.objectStoreNames.contains(this.settingsStoreName)) {
						db.createObjectStore(this.settingsStoreName);
					}

					if (!db.objectStoreNames.contains(this.linkedStoreName)) {
						const linked = db.createObjectStore(this.linkedStoreName, {
							keyPath: ['folderId', 'path']
						});
						linked.createIndex('folderId', 'folderId');
					}

					// File System Stores (Merged from fileSystem.ts)
					if (!db.objectStoreNames.contains(this.itemsStoreName)) {
						const itemStore = db.createObjectStore(this.itemsStoreName, {
							keyPath: 'id'
						});
						itemStore.createIndex('updatedAt', 'updatedAt', { unique: false });
						itemStore.createIndex('contentHash', 'contentHash', {
							unique: false
						});
					} else {
						// Ensure indexes exist if store existed
						const itemStore = tx.objectStore(this.itemsStoreName);
						if (!itemStore.indexNames.contains('updatedAt')) {
							itemStore.createIndex('updatedAt', 'updatedAt', {
								unique: false
							});
						}
						if (!itemStore.indexNames.contains('contentHash')) {
							itemStore.createIndex('contentHash', 'contentHash', {
								unique: false
							});
						}
					}

					if (!db.objectStoreNames.contains(this.blobsStoreName)) {
						db.createObjectStore(this.blobsStoreName, { keyPath: 'hash' });
					}
				};
			});
			database.onversionchange = () => {
				database.close();
				this.db = null;
				this.initPromise = null;
			};
			this.db = database;
		})().catch((error) => {
			this.initPromise = null;
			throw error;
		});

		return this.initPromise;
	}

	private async ensureDB(): Promise<IDBDatabase> {
		if (!this.db) await this.init();
		if (!this.db) throw new Error('Database not initialized');
		return this.db;
	}

	// --- File System Operations ---

	async findDuplicate(file: File): Promise<FileSystemItem | undefined> {
		const db = await this.ensureDB();
		const hash = await calculateHash(file);

		return new Promise<FileSystemItem | undefined>((resolve) => {
			const tx = db.transaction(this.itemsStoreName, 'readonly');
			const store = tx.objectStore(this.itemsStoreName);

			if (store.indexNames.contains('contentHash')) {
				const index = store.index('contentHash');
				const req = index.get(hash);
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => resolve(undefined);
			} else {
				resolve(undefined);
			}
		});
	}

	async saveFile(
		file: File,
		options?: Pick<FileSystemItem, 'thumbnail' | 'thumbnailVersion'>
	): Promise<FileSystemItem> {
		const buffer = await file.arrayBuffer();
		const [db, hash] = await Promise.all([this.ensureDB(), calculateHash(buffer)]);
		const item: FileSystemItem = {
			id: crypto.randomUUID(),
			name: file.name,
			type: 'file',
			contentHash: hash,
			size: file.size,
			mimeType: file.type,
			thumbnail: options?.thumbnail,
			thumbnailVersion: options?.thumbnailVersion,
			createdAt: Date.now(),
			updatedAt: Date.now()
		};

		return new Promise((resolve, reject) => {
			const tx = db.transaction([this.itemsStoreName, this.blobsStoreName], 'readwrite');
			const items = tx.objectStore(this.itemsStoreName);
			const blobs = tx.objectStore(this.blobsStoreName);
			const request = items.index('contentHash').get(hash);
			let savedItem = item;

			request.onsuccess = () => {
				const existing = request.result as FileSystemItem | undefined;
				if (existing) {
					savedItem = existing;
					if (!existing.thumbnail && options?.thumbnail) {
						savedItem = {
							...existing,
							thumbnail: options.thumbnail,
							thumbnailVersion: options.thumbnailVersion
						};
						items.put(savedItem);
					}
					// Repair a blob missing from a legacy entry when its bytes are reimported.
					const blobKey = blobs.getKey(hash);
					blobKey.onsuccess = () => {
						if (blobKey.result !== undefined) return;
						const count = items.index('contentHash').count(hash);
						count.onsuccess = () => {
							blobs.put({
								hash,
								data: buffer,
								refCount: count.result
							} satisfies BlobRecord);
						};
					};
					return;
				}

				blobs.put({ hash, data: buffer, refCount: 1 } satisfies BlobRecord);
				items.add(item);
			};

			tx.oncomplete = () => resolve(savedItem);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to save comic'));
		});
	}

	async getAllFiles(): Promise<FileSystemItem[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.itemsStoreName, 'readonly');
			const store = tx.objectStore(this.itemsStoreName);
			const request = store.getAll();

			request.onsuccess = () => {
				let items = request.result as FileSystemItem[];
				// Filter logic if needed, currently we assume items store only has files after revert
				items = items.filter((i) => i.type === 'file' || !i.type);
				items.sort((a, b) => b.updatedAt - a.updatedAt);
				resolve(items);
			};
			request.onerror = () => reject(new Error('Failed to list files'));
		});
	}

	async getRecentComics(limit = 12): Promise<LibraryComic[]> {
		const comics = await this.getLibraryComics();
		return comics.slice(0, limit);
	}

	async getLibraryComics(): Promise<LibraryComic[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([this.itemsStoreName, this.metadataStoreName], 'readonly');
			const items = tx.objectStore(this.itemsStoreName).getAll();
			const metadata = tx.objectStore(this.metadataStoreName).getAll();
			tx.oncomplete = () => {
				const byId = new Map((metadata.result as ComicBook[]).map((comic) => [comic.id, comic]));
				const comics = (items.result as FileSystemItem[])
					.filter((item) => item.type === 'file' || !item.type)
					.map((item) => {
						const comic = byId.get(item.id);
						if (!comic) return item;
						const lastRead = readingTimestamp(comic.lastRead);
						return {
							...item,
							metadata: {
								...comic,
								lastRead: lastRead === null ? undefined : new Date(lastRead)
							}
						};
					});
				comics.sort(
					(a: LibraryComic, b: LibraryComic) =>
						(readingTimestamp(b.metadata?.lastRead) ?? -1) -
							(readingTimestamp(a.metadata?.lastRead) ?? -1) ||
						b.updatedAt - a.updatedAt ||
						a.id.localeCompare(b.id)
				);
				resolve(comics);
			};
			tx.onabort = () => reject(tx.error ?? new Error('Failed to list comics'));
		});
	}

	async getFile(id: string): Promise<File | null> {
		const db = await this.ensureDB();

		return new Promise((resolve, reject) => {
			const tx = db.transaction([this.itemsStoreName, this.blobsStoreName], 'readonly');
			const request = tx.objectStore(this.itemsStoreName).get(id);
			let file: File | null = null;
			request.onsuccess = () => {
				const item = request.result as FileSystemItem | undefined;
				if (!item?.contentHash) return;
				const blob = tx.objectStore(this.blobsStoreName).get(item.contentHash);
				blob.onsuccess = () => {
					const record = blob.result as BlobRecord | undefined;
					if (record) {
						file = new File([record.data], item.name, {
							type: item.mimeType || 'application/octet-stream',
							lastModified: item.updatedAt
						});
					}
				};
			};
			tx.oncomplete = () => resolve(file);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to read comic file'));
		});
	}

	async getItem(id: string): Promise<FileSystemItem | null> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.itemsStoreName, 'readonly');
			const store = tx.objectStore(this.itemsStoreName);
			const req = store.get(id);
			req.onsuccess = () => resolve(req.result || null);
			req.onerror = () => reject(new Error('Failed to get item'));
		});
	}

	async saveImportedCover(id: string, thumbnail: string, thumbnailVersion: number): Promise<void> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.itemsStoreName, 'readwrite');
			const items = tx.objectStore(this.itemsStoreName);
			const request = items.get(id);
			request.onsuccess = () => {
				const item: FileSystemItem | undefined = request.result;
				if (item && (!item.thumbnail || (item.thumbnailVersion ?? 0) < thumbnailVersion)) {
					items.put({ ...item, thumbnail, thumbnailVersion });
				}
			};
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error ?? new Error('Failed to save the imported cover.'));
		});
	}

	async deleteComic(id: string): Promise<void> {
		const db = await this.ensureDB();

		return new Promise((resolve, reject) => {
			const tx = db.transaction(
				[this.itemsStoreName, this.blobsStoreName, this.metadataStoreName, this.pagesStoreName],
				'readwrite'
			);
			const items = tx.objectStore(this.itemsStoreName);
			const blobs = tx.objectStore(this.blobsStoreName);
			const item = items.get(id);
			item.onsuccess = () => {
				const hash = (item.result as FileSystemItem | undefined)?.contentHash;
				items.delete(id);
				if (!hash) return;

				const remaining = items.index('contentHash').count(hash);
				remaining.onsuccess = () => {
					if (remaining.result === 0) {
						blobs.delete(hash);
						return;
					}
					const blob = blobs.get(hash);
					blob.onsuccess = () => {
						const record = blob.result as BlobRecord | undefined;
						if (record) blobs.put({ ...record, refCount: remaining.result });
					};
				};
			};

			tx.objectStore(this.metadataStoreName).delete(id);
			const pages = tx.objectStore(this.pagesStoreName);
			const pagesReq = pages.index('comicId').openKeyCursor(IDBKeyRange.only(id));
			pagesReq.onsuccess = () => {
				const cursor = pagesReq.result;
				if (cursor) {
					pages.delete(cursor.primaryKey);
					cursor.continue();
				}
			};

			tx.oncomplete = () => {
				logger.info('ComicStorage', `Comic deleted: ${id}`);
				resolve();
			};
			tx.onabort = () => reject(tx.error ?? new Error('Failed to delete comic'));
		});
	}

	// --- Filter Config Operations (Numeric Parameters) ---

	async saveFilterConfig(comicId: string, config: FilterConfig | null): Promise<void> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const transaction = db.transaction(this.metadataStoreName, 'readwrite');
			const store = transaction.objectStore(this.metadataStoreName);
			const getRequest = store.get(comicId);
			getRequest.onsuccess = () => {
				const record = getRequest.result as ComicBook | undefined;
				if (record) {
					// Store full filter config (numeric parameters only - no injection risk).
					// A null config clears any previously saved filter.
					record.customFilter = config ?? undefined;
					const putRequest = store.put(record);
					putRequest.onsuccess = () => resolve();
					putRequest.onerror = () => reject(new Error('Failed to save filter config'));
				} else {
					reject(new Error('Comic not found'));
				}
			};
			getRequest.onerror = () =>
				reject(new Error('Failed to get metadata for filter config update'));
		});
	}

	async loadFilterConfig(comicId: string): Promise<FilterConfig | null> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const transaction = db.transaction(this.metadataStoreName, 'readonly');
			const store = transaction.objectStore(this.metadataStoreName);
			const request = store.get(comicId);

			request.onsuccess = () => {
				const record = request.result as ComicBook | null;
				resolve(record?.customFilter || null);
			};
			request.onerror = () => reject(new Error('Failed to retrieve filter config'));
		});
	}

	// --- Custom Filter Library (global, reusable) ---

	private customFiltersKey = 'customFilters';

	async getCustomFilters(): Promise<FilterConfig[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.settingsStoreName, 'readonly');
			const store = tx.objectStore(this.settingsStoreName);
			const req = store.get(this.customFiltersKey);
			req.onsuccess = () => resolve((req.result as FilterConfig[]) ?? []);
			req.onerror = () => reject(new Error('Failed to load custom filters'));
		});
	}

	async saveCustomFilter(config: FilterConfig): Promise<void> {
		const existing = await this.getCustomFilters();
		const idx = existing.findIndex((f) => f.id === config.id);
		if (idx >= 0) existing[idx] = config;
		else existing.push(config);
		await this.putCustomFilters(existing);
	}

	async deleteCustomFilter(id: string): Promise<void> {
		const existing = await this.getCustomFilters();
		await this.putCustomFilters(existing.filter((f) => f.id !== id));
	}

	private async putCustomFilters(filters: FilterConfig[]): Promise<void> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.settingsStoreName, 'readwrite');
			const store = tx.objectStore(this.settingsStoreName);
			const req = store.put(filters, this.customFiltersKey);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(new Error('Failed to save custom filters'));
		});
	}

	async getOrCreateComicMetadata(comic: ComicBook): Promise<ComicBook> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(
				[this.itemsStoreName, this.metadataStoreName, this.settingsStoreName],
				'readwrite'
			);
			const metadata = tx.objectStore(this.metadataStoreName);
			const settings = tx.objectStore(this.settingsStoreName);
			if (!comic.id.startsWith('local:')) {
				const item = tx.objectStore(this.itemsStoreName).getKey(comic.id);
				item.onsuccess = () => {
					if (item.result === undefined) tx.abort();
				};
			}
			const getComic = metadata.get(comic.id);
			let saved: ComicBook;

			getComic.onsuccess = () => {
				const existing = getComic.result as ComicBook | undefined;
				saved = existing ?? comic;
				if (existing && !existing.pages?.length) {
					saved = {
						...existing,
						pages: comic.pages,
						totalPages: comic.totalPages,
						currentPage: Math.min(existing.currentPage ?? 0, Math.max(0, comic.totalPages - 1))
					};
				}
				const hash = saved.contentHash ?? comic.contentHash;
				if (!hash) {
					metadata.put(saved);
					return;
				}

				saved = { ...saved, contentHash: hash };
				const getPending = settings.get(this.pendingProgressKey);
				getPending.onsuccess = () => {
					const pending = (getPending.result as ReadingProgressEntry[] | undefined) ?? [];
					const restored = pending.find((entry) => entry.contentHash === hash);
					if (restored) {
						if (restored.lastRead > (readingTimestamp(saved.lastRead) ?? -1)) {
							saved = this.applyBackupEntry(saved, restored);
						}
						settings.put(
							pending.filter((entry) => entry.contentHash !== hash),
							this.pendingProgressKey
						);
					}
					metadata.put(saved);
				};
			};

			tx.oncomplete = () => resolve(saved);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to initialize comic metadata'));
		});
	}

	async getComicMetadata(id: string): Promise<ComicBook | null> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const transaction = db.transaction(this.metadataStoreName, 'readonly');
			const store = transaction.objectStore(this.metadataStoreName);
			const request = store.get(id);

			request.onsuccess = () => resolve((request.result as ComicBook) || null);
			request.onerror = () => reject(new Error('Failed to retrieve comic metadata'));
		});
	}

	async updateLastAccessed(
		id: string,
		data?: { currentPage?: number; totalPages?: number; linkedSource?: LinkedComicSource }
	): Promise<void> {
		const db = await this.ensureDB();

		return new Promise((resolve, reject) => {
			const transaction = db.transaction(this.metadataStoreName, 'readwrite');
			const store = transaction.objectStore(this.metadataStoreName);
			const getRequest = store.get(id);

			getRequest.onsuccess = () => {
				const record = getRequest.result as ComicBook | undefined;
				if (!record) return;
				record.lastRead = new Date();
				if (typeof data?.currentPage === 'number') {
					if (record.currentPage !== data.currentPage) {
						record.lastReadThumbnail = undefined;
						record.lastReadThumbnailVersion = undefined;
					}
					record.currentPage = data.currentPage;
				}
				if (typeof data?.totalPages === 'number') record.totalPages = data.totalPages;
				if (data?.linkedSource) record.linkedSource = data.linkedSource;
				store.put(record);
			};
			transaction.oncomplete = () => resolve();
			transaction.onabort = () =>
				reject(transaction.error ?? new Error('Failed to update comic progress'));
		});
	}

	/** Renames an imported comic: updates its title and file name (keeping the extension). */
	async renameComic(id: string, title: string): Promise<FileSystemItem> {
		const trimmed = title.trim();
		if (!trimmed) throw new Error('Title cannot be empty');
		const db = await this.ensureDB();

		return new Promise((resolve, reject) => {
			const tx = db.transaction([this.itemsStoreName, this.metadataStoreName], 'readwrite');
			const items = tx.objectStore(this.itemsStoreName);
			const metadata = tx.objectStore(this.metadataStoreName);
			let updated: FileSystemItem | undefined;

			const itemRequest = items.get(id);
			itemRequest.onsuccess = () => {
				const item = itemRequest.result as FileSystemItem | undefined;
				if (!item) {
					tx.abort();
					return;
				}
				updated = { ...item, name: renamedFileName(item.name, trimmed) };
				items.put(updated);

				const metadataRequest = metadata.get(id);
				metadataRequest.onsuccess = () => {
					const record = metadataRequest.result as ComicBook | undefined;
					if (record && updated) {
						metadata.put({ ...record, title: trimmed, filename: updated.name });
					}
				};
			};
			tx.oncomplete = () => {
				if (updated) resolve(updated);
				else reject(new Error('Comic not found'));
			};
			tx.onabort = () => reject(tx.error ?? new Error('Failed to rename comic'));
		});
	}

	async updateProgress(id: string, currentPage: number, totalPages?: number): Promise<void> {
		await this.updateLastAccessed(id, { currentPage, totalPages });
	}

	async saveProgressThumbnail(
		id: string,
		pageIndex: number,
		thumbnail: string,
		version: number
	): Promise<void> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.metadataStoreName, 'readwrite');
			const store = tx.objectStore(this.metadataStoreName);
			const read = store.get(id);
			read.onsuccess = () => {
				const comic = read.result as ComicBook | undefined;
				if (comic?.currentPage === pageIndex) {
					store.put({ ...comic, lastReadThumbnail: thumbnail, lastReadThumbnailVersion: version });
				}
			};
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error ?? new Error('Failed to save reading thumbnail'));
		});
	}

	async exportReadingProgress(): Promise<ReadingProgressEntry[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([
				this.itemsStoreName,
				this.metadataStoreName,
				this.settingsStoreName
			]);
			const items = tx.objectStore(this.itemsStoreName).getAll();
			const comics = tx.objectStore(this.metadataStoreName).getAll();
			const pending = tx.objectStore(this.settingsStoreName).get(this.pendingProgressKey);
			tx.oncomplete = () => {
				const hashes = new Map(
					(items.result as FileSystemItem[]).map((item) => [item.id, item.contentHash])
				);
				const entries = [...((pending.result as ReadingProgressEntry[] | undefined) ?? [])];

				for (const comic of comics.result as ComicBook[]) {
					const contentHash = comic.contentHash ?? hashes.get(comic.id);
					const lastRead = readingTimestamp(comic.lastRead);
					if (
						!contentHash ||
						lastRead === null ||
						!comic.totalPages ||
						!Number.isInteger(comic.currentPage)
					)
						continue;
					entries.push({
						contentHash,
						currentPage: Math.max(0, Math.min(comic.currentPage, comic.totalPages - 1)),
						totalPages: comic.totalPages,
						lastRead
					});
				}

				resolve([...latestProgress(entries).values()]);
			};
			tx.onabort = () => reject(tx.error ?? new Error('Failed to export reading progress'));
		});
	}

	async restoreReadingProgress(entries: ReadingProgressEntry[]): Promise<{
		restored: number;
		pending: number;
		unchanged: number;
	}> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(
				[this.itemsStoreName, this.metadataStoreName, this.settingsStoreName],
				'readwrite'
			);
			const metadata = tx.objectStore(this.metadataStoreName);
			const settings = tx.objectStore(this.settingsStoreName);
			const items = tx.objectStore(this.itemsStoreName).getAll();
			const saved = metadata.getAll();
			const loadPending = settings.get(this.pendingProgressKey);
			const incoming = latestProgress(entries);
			const matched = new Set<string>();
			const updated = new Set<string>();

			loadPending.onsuccess = () => {
				const previousPending = (loadPending.result as ReadingProgressEntry[] | undefined) ?? [];
				const pending = latestProgress([...previousPending, ...incoming.values()]);
				const hashes = new Map(
					(items.result as FileSystemItem[]).map((item) => [item.id, item.contentHash])
				);
				for (const comic of saved.result as ComicBook[]) {
					const hash = comic.contentHash ?? hashes.get(comic.id);
					if (!hash || !incoming.has(hash) || !comic.totalPages) continue;
					matched.add(hash);
					const entry = pending.get(hash)!;
					if (entry.lastRead > (readingTimestamp(comic.lastRead) ?? -1)) {
						metadata.put(this.applyBackupEntry(comic, entry));
						updated.add(hash);
					}
				}

				for (const hash of matched) pending.delete(hash);
				settings.put([...pending.values()], this.pendingProgressKey);
			};

			tx.oncomplete = () =>
				resolve({
					restored: updated.size,
					pending: incoming.size - matched.size,
					unchanged: matched.size - updated.size
				});
			tx.onabort = () => reject(tx.error ?? new Error('Failed to restore reading progress'));
		});
	}

	private applyBackupEntry(comic: ComicBook, entry: ReadingProgressEntry): ComicBook {
		const currentPage = Math.min(entry.currentPage, Math.max(0, comic.totalPages - 1));
		return {
			...comic,
			currentPage,
			lastRead: new Date(entry.lastRead),
			lastReadThumbnail: currentPage === comic.currentPage ? comic.lastReadThumbnail : undefined,
			lastReadThumbnailVersion:
				currentPage === comic.currentPage ? comic.lastReadThumbnailVersion : undefined
		};
	}

	async savePageBlob(comicId: string, pageIndex: number, blob: Blob): Promise<void> {
		const db = await this.ensureDB();
		const key = `${comicId}-${pageIndex}`;

		return new Promise((resolve, reject) => {
			const tx = db.transaction([this.metadataStoreName, this.pagesStoreName], 'readwrite');
			const comic = tx.objectStore(this.metadataStoreName).getKey(comicId);
			comic.onsuccess = () => {
				if (comic.result !== undefined) {
					tx.objectStore(this.pagesStoreName).put({
						key,
						comicId,
						pageIndex,
						blob,
						cachedAt: new Date()
					});
				}
			};
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error ?? new Error('Failed to cache comic page'));
		});
	}

	async getPageBlob(comicId: string, pageIndex: number): Promise<Blob | null> {
		const db = await this.ensureDB();
		const key = `${comicId}-${pageIndex}`;

		return new Promise((resolve, reject) => {
			const transaction = db.transaction(this.pagesStoreName, 'readonly');
			const store = transaction.objectStore(this.pagesStoreName);
			const request = store.get(key);

			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const result = request.result;
				resolve(result ? result.blob : null);
			};
		});
	}

	async getStorageEstimate(): Promise<{
		usage: number;
		quota: number;
		percentage: number;
	}> {
		if ('storage' in navigator && 'estimate' in navigator.storage) {
			const estimate = await navigator.storage.estimate();
			const usage = estimate.usage || 0;
			const quota = estimate.quota || 0;
			const percentage = quota > 0 ? (usage / quota) * 100 : 0;

			return {
				usage,
				quota,
				percentage: Math.round(percentage * 100) / 100
			};
		}
		return { usage: 0, quota: 0, percentage: 0 };
	}

	// --- Linked folder catalog ---

	async getLinkedComics(folderId: string): Promise<LinkedComic[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.linkedStoreName, 'readonly');
			const request = tx.objectStore(this.linkedStoreName).index('folderId').getAll(folderId);
			request.onsuccess = () => resolve(request.result as LinkedComic[]);
			request.onerror = () => reject(request.error);
		});
	}

	async getLinkedComic(folderId: string, path: string): Promise<LinkedComic | undefined> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.linkedStoreName, 'readonly');
			const request = tx.objectStore(this.linkedStoreName).get([folderId, path]);
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	}

	async getRecentLinkedComics(folderId: string, limit = 12) {
		const db = await this.ensureDB();
		return new Promise<ReturnType<typeof linkedReadingHistory>>((resolve, reject) => {
			const tx = db.transaction([this.linkedStoreName, this.metadataStoreName], 'readonly');
			const catalog = tx.objectStore(this.linkedStoreName);
			const request = tx.objectStore(this.metadataStoreName).getAll();
			let metadata: ComicBook[] = [];
			let entries: LinkedComic[] = [];
			request.onsuccess = () => {
				metadata = (request.result as ComicBook[]).filter(
					(comic) =>
						comic.id.startsWith('local:') &&
						readingTimestamp(comic.lastRead) !== null &&
						(!comic.linkedSource || comic.linkedSource.folderId === folderId)
				);
				if (metadata.some((comic) => !comic.linkedSource)) {
					const legacy = catalog.index('folderId').getAll(folderId);
					legacy.onsuccess = () => {
						entries = legacy.result as LinkedComic[];
					};
					return;
				}
				const paths = new Set(
					metadata.flatMap((comic) => (comic.linkedSource ? [comic.linkedSource.path] : []))
				);
				for (const path of paths) {
					const match = catalog.get([folderId, path]);
					match.onsuccess = () => {
						if (match.result) entries.push(match.result as LinkedComic);
					};
				}
			};
			tx.oncomplete = () => resolve(linkedReadingHistory(folderId, entries, metadata, limit));
			tx.onabort = () => reject(tx.error ?? new Error('Failed to load linked reading history.'));
		});
	}

	async syncLinkedComics(
		folderId: string,
		files: readonly Pick<LinkedComic, 'path' | 'name'>[]
	): Promise<LinkedComic[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.linkedStoreName, 'readwrite');
			const store = tx.objectStore(this.linkedStoreName);
			const request = store.index('folderId').getAll(folderId);
			const comics: LinkedComic[] = [];
			request.onsuccess = () => {
				const existing = new Map(
					(request.result as LinkedComic[]).map((comic) => [comic.path, comic])
				);
				for (const { name, path } of files) {
					const saved = existing.get(path);
					existing.delete(path);
					const comic = saved ?? { folderId, path, name };
					if (!saved) store.add(comic);
					comics.push(comic);
				}
				for (const path of existing.keys()) store.delete([folderId, path]);
			};
			tx.oncomplete = () => resolve(comics);
			tx.onabort = () =>
				reject(tx.error ?? new Error('Failed to update the linked folder catalog.'));
		});
	}

	async saveLinkedComic(
		previous: LinkedComic,
		updated: LinkedComic
	): Promise<LinkedComic | undefined> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.linkedStoreName, 'readwrite');
			const store = tx.objectStore(this.linkedStoreName);
			const request = store.get([previous.folderId, previous.path]);
			let result: LinkedComic | undefined;
			request.onsuccess = () => {
				const current = request.result as LinkedComic | undefined;
				result = current;
				if (!current) return;
				const sameFile =
					current.size === updated.size && current.lastModified === updated.lastModified;
				const matchesPrevious =
					current.size === previous.size && current.lastModified === previous.lastModified;
				if (sameFile) {
					const useUpdatedThumbnail =
						updated.thumbnail &&
						(!current.thumbnail ||
							(updated.thumbnailVersion ?? 0) >= (current.thumbnailVersion ?? 0));
					result = {
						...updated,
						thumbnail: useUpdatedThumbnail ? updated.thumbnail : current.thumbnail,
						thumbnailVersion: useUpdatedThumbnail
							? updated.thumbnailVersion
							: current.thumbnailVersion,
						totalPages: updated.totalPages ?? current.totalPages,
						seriesMetadata:
							updated.seriesMetadata === undefined ? current.seriesMetadata : updated.seriesMetadata
					};
				} else if (matchesPrevious) {
					result = updated;
				} else {
					return;
				}
				store.put(result);
			};
			tx.oncomplete = () => resolve(result);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to save the linked comic cover.'));
		});
	}

	// --- Page bookmarks ---

	async setPageBookmarked(
		archiveHash: string,
		pageIndex: number,
		bookmarked: boolean,
		title?: string
	): Promise<number[]> {
		const key = BOOKMARK_PREFIX + archiveHash;
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.settingsStoreName, 'readwrite');
			const store = tx.objectStore(this.settingsStoreName);
			const request = store.get(key);
			let updated: number[] = [];
			request.onsuccess = () => {
				const record = readBookmarkRecord(request.result);
				const pages = new Set(record.pages);
				if (bookmarked) pages.add(pageIndex);
				else pages.delete(pageIndex);
				updated = [...pages].sort((a, b) => a - b);
				if (updated.length) store.put({ pages: updated, title: title ?? record.title }, key);
				else store.delete(key);
			};
			tx.oncomplete = () => resolve(updated);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to update bookmarks'));
		});
	}

	async getPageBookmarks(archiveHash: string): Promise<number[]> {
		const record = await this.getSetting<BookmarkRecord | number[]>(BOOKMARK_PREFIX + archiveHash);
		return readBookmarkRecord(record ?? undefined).pages;
	}

	async getBookmarkedComics(): Promise<BookmarkedComic[]> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([
				this.settingsStoreName,
				this.itemsStoreName,
				this.metadataStoreName,
				this.linkedStoreName
			]);
			const settings = tx.objectStore(this.settingsStoreName);
			const items = tx.objectStore(this.itemsStoreName).index('contentHash');
			const metadata = tx.objectStore(this.metadataStoreName);
			const catalog = tx.objectStore(this.linkedStoreName);
			const range = IDBKeyRange.bound(BOOKMARK_PREFIX, BOOKMARK_PREFIX + '\uffff');
			const request = settings.openCursor(range);
			const comics: BookmarkedComic[] = [];

			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return;
				const record = readBookmarkRecord(cursor.value);
				const archiveHash = String(cursor.key).slice(BOOKMARK_PREFIX.length);
				if (record.pages.length) {
					const comic: BookmarkedComic = { ...record, archiveHash };
					comics.push(comic);
					const linked = metadata.get('local:' + archiveHash);
					linked.onsuccess = () => {
						const book: ComicBook | undefined = linked.result;
						comic.linkedSource = book?.linkedSource;
						if (!comic.imported && book) {
							comic.title = book.title;
						}
						comic.thumbnail ??= book?.coverThumbnail;
						const source = book?.linkedSource;
						if (!source) return;
						const cover = catalog.get([source.folderId, source.path]);
						cover.onsuccess = () => {
							const entry: LinkedComic | undefined = cover.result;
							if (
								!comic.imported?.thumbnail &&
								entry?.thumbnail &&
								entry.size === source.size &&
								entry.lastModified === source.lastModified
							) {
								comic.thumbnail = entry.thumbnail;
								comic.thumbnailVersion = entry.thumbnailVersion;
							}
						};
					};
					const imported = items.get(archiveHash);
					imported.onsuccess = () => {
						const item: FileSystemItem | undefined = imported.result;
						if (!item) return;
						comic.imported = item;
						comic.title = titleFromFileName(item.name);
						if (item.thumbnail) {
							comic.thumbnail = item.thumbnail;
							comic.thumbnailVersion = item.thumbnailVersion;
						}
						const book = metadata.get(item.id);
						book.onsuccess = () => {
							const saved: ComicBook | undefined = book.result;
							comic.title = saved?.title ?? comic.title;
							comic.thumbnail ??= saved?.coverThumbnail;
						};
					};
				}
				cursor.continue();
			};
			tx.oncomplete = () => resolve(comics);
			tx.onabort = () => reject(tx.error ?? new Error('Failed to list bookmarks'));
		});
	}

	// --- Settings Operations ---

	async saveSetting(key: string, value: unknown): Promise<void> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.settingsStoreName, 'readwrite');
			const store = tx.objectStore(this.settingsStoreName);
			store.put(value, key);

			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error ?? new Error(`Failed to save setting: ${key}`));
		});
	}

	async getSetting<T>(key: string): Promise<T | null> {
		const db = await this.ensureDB();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(this.settingsStoreName, 'readonly');
			const store = tx.objectStore(this.settingsStoreName);
			const request = store.get(key);

			request.onsuccess = () => resolve((request.result as T) || null);
			request.onerror = () => reject(new Error(`Failed to get setting: ${key}`));
		});
	}
}

export const comicStorage = new ComicStorageManager();
