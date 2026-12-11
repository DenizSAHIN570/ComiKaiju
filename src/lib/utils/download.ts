/** Saves a File through the browser's download mechanism. */
export function downloadFile(file: File): void {
	const url = URL.createObjectURL(file);
	const link = document.createElement('a');
	link.href = url;
	link.download = file.name;
	document.body.appendChild(link);
	link.click();
	link.remove();
	// Revoke after a tick so the download has started.
	setTimeout(() => URL.revokeObjectURL(url), 0);
}
