import { describe, expect, it } from 'vitest';
import { renamedFileName, titleFromFileName } from './format.js';

describe('titleFromFileName', () => {
	it('strips comic archive extensions, case-insensitively', () => {
		expect(titleFromFileName('Saga Vol 1.cbz')).toBe('Saga Vol 1');
		expect(titleFromFileName('Saga.RAR')).toBe('Saga');
	});

	it('leaves other names alone', () => {
		expect(titleFromFileName('Notes.txt')).toBe('Notes.txt');
		expect(titleFromFileName('Vol. 1')).toBe('Vol. 1');
	});
});

describe('renamedFileName', () => {
	it('keeps the current extension', () => {
		expect(renamedFileName('Old.cbz', 'New Title')).toBe('New Title.cbz');
	});

	it('only keeps the last extension segment', () => {
		expect(renamedFileName('Vol. 1.rar', 'Saga')).toBe('Saga.rar');
	});

	it('uses the bare title when there is no extension', () => {
		expect(renamedFileName('Old', 'New')).toBe('New');
	});

	it('does not treat a leading dot as an extension', () => {
		expect(renamedFileName('.hidden', 'New')).toBe('New');
	});
});
