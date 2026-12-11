import { Archive } from 'libarchive.js';
import type { ComicPage } from '../../types/comic.js';
import { logger } from '../services/logger.js';

type ArchiveReader = Awaited<ReturnType<typeof Archive.open>>;

interface ArchiveFile {
	extract(): Promise<File>;
}

interface ArchiveConnection {
	controller: AbortController;
	worker?: Worker;
	archive?: ArchiveReader;
	comicInfo?: ArchiveFile;
}

const WORKER_TIMEOUT_MS = 60_000;
const IMAGE_TYPES: Record<string, string> = {
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.gif': 'image/gif',
	'.bmp': 'image/bmp',
	'.webp': 'image/webp'
};

function imageType(filename: string): string | undefined {
	return IMAGE_TYPES[filename.slice(filename.lastIndexOf('.')).toLowerCase()];
}

function isArchiveFile(item: unknown): item is ArchiveFile {
	return (
		item !== null &&
		typeof item === 'object' &&
		'extract' in item &&
		typeof item.extract === 'function'
	);
}

export async function detectArchiveType(blob: Blob): Promise<'zip' | 'rar' | 'unknown'> {
	const bytes = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
	if (
		bytes[0] === 0x50 &&
		bytes[1] === 0x4b &&
		((bytes[2] === 0x03 && bytes[3] === 0x04) ||
			(bytes[2] === 0x05 && bytes[3] === 0x06) ||
			(bytes[2] === 0x07 && bytes[3] === 0x08))
	) {
		return 'zip';
	}
	const rarPrefix = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
	if (
		rarPrefix.every((byte, index) => bytes[index] === byte) &&
		(bytes[6] === 0x00 || (bytes[6] === 0x01 && bytes[7] === 0x00))
	) {
		return 'rar';
	}
	return 'unknown';
}

class ArchiveManager {
	private connection: ArchiveConnection | undefined;
	private entries = new WeakMap<ComicPage, ArchiveFile>();

	async openArchive(file: File): Promise<ComicPage[]> {
		this.cleanup();
		const connection: ArchiveConnection = { controller: new AbortController() };
		this.connection = connection;

		try {
			connection.archive = await this.runWorker(
				connection,
				async () => {
					if (!(await this.isSupported(file))) {
						throw new Error('Choose a CBZ, CBR, ZIP, or RAR archive.');
					}
					connection.controller.signal.throwIfAborted();
					Archive.init({
						getWorker: () => this.createWorker(connection)
					});
					return Archive.open(file);
				},
				'The archive reader did not finish opening the file.'
			);
			const archive = connection.archive;
			const files = await this.runWorker(
				connection,
				async (): Promise<unknown> => archive.getFilesObject(),
				'The archive reader did not finish listing pages.'
			);
			const entries: { name: string; file: ArchiveFile }[] = [];

			function collectPages(value: unknown, parent = '') {
				if (value === null || typeof value !== 'object') return;
				for (const [name, item] of Object.entries(value)) {
					const path = parent ? parent + '/' + name : name;
					if (isArchiveFile(item)) {
						if (imageType(path)) entries.push({ name: path, file: item });
						if (name.toLowerCase() === 'comicinfo.xml' && (!connection.comicInfo || !parent)) {
							connection.comicInfo = item;
						}
					} else {
						collectPages(item, path);
					}
				}
			}

			collectPages(files);
			entries.sort((a, b) =>
				a.name.localeCompare(b.name, undefined, {
					numeric: true,
					sensitivity: 'base'
				})
			);
			if (entries.length === 0) {
				throw new Error('No supported images were found in this archive.');
			}

			return entries.map((entry, index) => {
				const page: ComicPage = { index, filename: entry.name };
				this.entries.set(page, entry.file);
				return page;
			});
		} catch (error) {
			this.closeConnection(connection, error);
			throw error;
		}
	}

	async readComicInfo(): Promise<string | undefined> {
		const connection = this.connection;
		const entry = connection?.comicInfo;
		if (!connection || !entry) return;
		const file = await this.runWorker(
			connection,
			() => entry.extract(),
			'The archive reader did not finish extracting ComicInfo.xml.'
		);
		if (file.size <= 1024 * 1024) return file.text();
	}

	async extractPage(page: ComicPage): Promise<Blob> {
		if (page.blob) return page.blob;
		const connection = this.connection;
		const entry = this.entries.get(page);
		if (!connection || !entry) {
			throw new Error('This comic page is no longer available.');
		}

		const file = await this.runWorker(
			connection,
			() => entry.extract(),
			'The archive reader did not finish extracting this page.'
		);
		connection.controller.signal.throwIfAborted();
		return new Blob([file], {
			type: imageType(page.filename) ?? 'image/jpeg'
		});
	}

	async loadPage(page: ComicPage): Promise<void> {
		page.blob = await this.extractPage(page);
	}

	async isSupported(file: File): Promise<boolean> {
		return (await detectArchiveType(file)) !== 'unknown';
	}

	getFileType(file: File): Promise<'zip' | 'rar' | 'unknown'> {
		return detectArchiveType(file);
	}

	cleanup(): void {
		if (this.connection) {
			this.closeConnection(this.connection, new Error('This archive was closed.'));
		}
	}

	private createWorker(connection: ArchiveConnection): Worker {
		const worker = new Worker(import.meta.env.BASE_URL + 'libarchive/worker-bundle.js', {
			type: 'module'
		});
		connection.worker = worker;
		const onFailure = () => {
			this.closeConnection(
				connection,
				new Error('The archive reader could not start or stopped unexpectedly.')
			);
		};
		worker.addEventListener('error', onFailure);
		worker.addEventListener('messageerror', onFailure);
		return worker;
	}

	private async runWorker<T>(
		connection: ArchiveConnection,
		run: () => Promise<T>,
		timeoutMessage: string
	): Promise<T> {
		const { signal } = connection.controller;
		signal.throwIfAborted();

		let rejectAbort: (reason: unknown) => void = () => {};
		const aborted = new Promise<never>((_, reject) => {
			rejectAbort = reject;
		});
		const onAbort = () => rejectAbort(signal.reason);
		signal.addEventListener('abort', onAbort, { once: true });
		const timeout = setTimeout(
			() => this.closeConnection(connection, new Error(timeoutMessage)),
			WORKER_TIMEOUT_MS
		);
		try {
			return await Promise.race([
				aborted,
				Promise.resolve().then(() => {
					signal.throwIfAborted();
					return run();
				})
			]);
		} finally {
			clearTimeout(timeout);
			signal.removeEventListener('abort', onAbort);
		}
	}

	private closeConnection(connection: ArchiveConnection, reason: unknown) {
		if (connection.controller.signal.aborted) return;
		if (this.connection === connection) {
			this.connection = undefined;
			this.entries = new WeakMap();
		}
		connection.controller.abort(reason);
		const { archive, worker } = connection;
		connection.archive = undefined;
		connection.worker = undefined;
		if (archive) {
			void archive
				.close()
				.catch((error: unknown) => logger.warn('ArchiveManager', 'Could not close archive', error));
		} else {
			worker?.terminate();
		}
	}
}

export default ArchiveManager;
