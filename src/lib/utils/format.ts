export function formatBytes(bytes: number): string {
	if (bytes === 0) return '0 Bytes';
	const k = 1024;
	const sizes = ['Bytes', 'KB', 'MB', 'GB'];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
}

/** Display title for a comic file: its name without the archive extension. */
export function titleFromFileName(name: string): string {
	return name.replace(/\.(cbz|zip|cbr|rar)$/i, '');
}

/** File name for a renamed comic: the new title plus the current file's extension, if any. */
export function renamedFileName(currentName: string, title: string): string {
	const dot = currentName.lastIndexOf('.');
	const extension = dot > 0 ? currentName.slice(dot) : '';
	return title + extension;
}
