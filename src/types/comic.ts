import type { FilterConfig } from './filterConfig';

export interface ComicPage {
	filename: string;
	index: number;
	blob?: Blob;
	url?: string;
	// For universal archive support (ZIP/RAR/CBR)
	entry?: any; // Archive entry from archive library
}

export interface ComicBook {
	id: string;
	title: string;
	filename: string;
	pages: ComicPage[];
	currentPage: number;
	totalPages: number;
	lastRead?: Date;
	contentHash?: string;
	linkedSource?: LinkedComicSource;
	coverThumbnail?: string; // Base64 encoded thumbnail
	lastReadThumbnail?: string; // data URL of the last-read page (Continue-band background)
	lastReadThumbnailVersion?: number;

	// Custom filter configuration (numeric parameters only)
	customFilter?: FilterConfig;
}

export interface ArchiveEntry {
	filename: string;
	index: number;
	size: number;
	compressed_size?: number;
	is_file: boolean;
	isDirectory?: boolean; // For backward compatibility
}

export interface FileSystemItem {
	id: string;
	name: string;
	type: 'file';
	contentHash: string;
	size: number;
	mimeType: string;
	thumbnail?: string;
	thumbnailVersion?: number;
	createdAt: number;
	updatedAt: number;
}

export interface LinkedComic {
	folderId: string;
	path: string;
	name: string;
	size?: number;
	lastModified?: number;
	totalPages?: number;
	thumbnail?: string;
	thumbnailVersion?: number;
	seriesMetadata?: ComicSeriesMetadata | null;
}

export interface ComicSeriesMetadata {
	series?: string;
	number?: number;
	volume?: number;
}

export interface LinkedComicSource {
	folderId: string;
	path: string;
	size: number;
	lastModified: number;
}

export interface BlobRecord {
	hash: string;
	data: ArrayBuffer;
	refCount: number;
}

// Worker message types
export interface WorkerMessage {
	id: string;
	type: 'LIST_ARCHIVE' | 'EXTRACT_PAGE' | 'ERROR';
	payload?: any;
}

export interface ListArchiveMessage extends WorkerMessage {
	type: 'LIST_ARCHIVE';
	payload: {
		file: File;
	};
}

export interface ExtractPageMessage extends WorkerMessage {
	type: 'EXTRACT_PAGE';
	payload: {
		index: number;
	};
}

export interface WorkerResponse {
	id: string;
	type: 'ARCHIVE_LISTED' | 'PAGE_EXTRACTED' | 'ERROR';
	payload?: any;
}

export interface ArchiveListedResponse extends WorkerResponse {
	type: 'ARCHIVE_LISTED';
	payload: {
		entries: ArchiveEntry[];
	};
}

export interface PageExtractedResponse extends WorkerResponse {
	type: 'PAGE_EXTRACTED';
	payload: {
		index?: number;
		blob: Blob;
	};
}
