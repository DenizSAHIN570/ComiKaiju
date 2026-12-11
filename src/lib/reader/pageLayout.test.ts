import { describe, expect, it } from 'vitest';
import { getPageRange, getPageTurn } from './pageLayout';

describe('paged reader layout', () => {
	it('pairs adjacent pages and preserves the spread for either saved page', () => {
		expect(getPageRange(0, 6, 'double')).toEqual({ first: 0, last: 1 });
		expect(getPageRange(1, 6, 'double')).toEqual({ first: 0, last: 1 });
		expect(getPageRange(3, 6, 'double')).toEqual({ first: 2, last: 3 });
		expect(getPageRange(3, 6, 'single')).toEqual({ first: 3, last: 3 });
	});

	it('keeps an odd last page alone and stops at each boundary', () => {
		expect(getPageRange(4, 5, 'double')).toEqual({ first: 4, last: 4 });
		expect(getPageRange(0, 1, 'double')).toEqual({ first: 0, last: 0 });
		expect(getPageTurn(0, 5, 'double', -1)).toBeNull();
		expect(getPageTurn(4, 5, 'double', 1)).toBeNull();
		expect(getPageTurn(0, 0, 'double', 1)).toBeNull();
	});

	it('turns by one spread and records the last page shown', () => {
		expect(getPageTurn(0, 6, 'double', 1)).toBe(3);
		expect(getPageTurn(3, 6, 'double', 1)).toBe(5);
		expect(getPageTurn(5, 6, 'double', -1)).toBe(3);
		expect(getPageTurn(2, 5, 'double', 1)).toBe(4);
		expect(getPageTurn(2, 5, 'single', 1)).toBe(3);
	});

	it('shows the cover alone and preserves the selected page when shifting', () => {
		expect(getPageRange(0, 6, 'double', 'cover-alone')).toEqual({ first: 0, last: 0 });
		expect(getPageRange(2, 6, 'double', 'cover-alone')).toEqual({ first: 1, last: 2 });
		expect(getPageRange(2, 6, 'double', 'paired')).toEqual({ first: 2, last: 3 });
		expect(getPageRange(5, 6, 'double', 'cover-alone')).toEqual({ first: 5, last: 5 });
		expect(getPageRange(2, 6, 'single', 'cover-alone')).toEqual({ first: 2, last: 2 });
	});

	it('turns through the shifted spreads and both loose pages', () => {
		expect(getPageTurn(0, 6, 'double', 1, 'cover-alone')).toBe(2);
		expect(getPageTurn(1, 6, 'double', -1, 'cover-alone')).toBe(0);
		expect(getPageTurn(4, 6, 'double', 1, 'cover-alone')).toBe(5);
		expect(getPageTurn(5, 6, 'double', -1, 'cover-alone')).toBe(4);
		expect(getPageTurn(5, 6, 'double', 1, 'cover-alone')).toBeNull();
	});
});
