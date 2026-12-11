declare global {
	namespace App {
		interface PageState {
			readerLibraryFragment?: string;
			readerReturnHome?: boolean;
			readerReturnToBookmarks?: boolean;
			libraryFragment?: string;
		}
	}
}

export {};
