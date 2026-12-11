declare global {
  namespace App {
    interface PageState {
      readerLibraryFragment?: string;
      readerReturnHome?: boolean;
      libraryFragment?: string;
    }
  }
}

export {};
