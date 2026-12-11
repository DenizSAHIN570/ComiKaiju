import { describe, expect, it } from 'vitest';
import { getNextLinkedIssue, getReaderIssue, parseSeriesMetadata } from './readerSeries';

describe('reader series identification', () => {
	it('uses the ComicInfo series even when the file has been renamed', () => {
		const xml =
			'<ComicInfo><Title>Issue subtitle</Title><Series>  Night &amp; Day  </Series><Number>2</Number></ComicInfo>';
		expect(getReaderIssue('Local title.cbz', parseSeriesMetadata(xml))).toMatchObject({
			series: 'Night & Day',
			number: 2
		});
	});

	it('matches numbered issues when metadata is missing or malformed', () => {
		expect(getReaderIssue('Night & Day #002 (2025).cbz')).toMatchObject({
			series: 'Night & Day',
			number: 2
		});
		expect(getReaderIssue('Night & Day v03.cbr', parseSeriesMetadata('<broken'))).toMatchObject({
			series: 'Night & Day',
			number: 3
		});
		expect(getReaderIssue('Standalone story.cbz')).toBeUndefined();
	});

	it('fills in missing issue fields from the filename and preserves supplied values', () => {
		const seriesOnly = parseSeriesMetadata(
			'<ComicInfo><Series>Absolute Batman</Series><Number>unknown</Number></ComicInfo>'
		);
		expect(getReaderIssue('AbsBat 6.cbz', seriesOnly)).toMatchObject({
			series: 'Absolute Batman',
			number: 6
		});
		const numberOnly = parseSeriesMetadata('<ComicInfo><Number>007</Number></ComicInfo>');
		expect(getReaderIssue('Absolute Batman 6.cbz', numberOnly)).toMatchObject({
			series: 'Absolute Batman',
			number: 7
		});
	});

	it('matches series across case and whitespace differences', () => {
		expect(getReaderIssue('Night  & Day 1.cbz')?.seriesKey).toBe('night & day');
	});

	it('uses Number or the Issue field found in some archives, regardless of Count', () => {
		expect(
			parseSeriesMetadata(
				'<ComicInfo><Series>Night &amp; Day</Series><Number>006</Number><Issue>3</Issue><Count>12</Count><Volume>2</Volume></ComicInfo>'
			)
		).toEqual({ series: 'Night & Day', number: 6, volume: 2 });
		expect(parseSeriesMetadata('<ComicInfo><Issue>6.5</Issue></ComicInfo>')?.number).toBe(6.5);
		expect(
			parseSeriesMetadata('<ComicInfo><Count>12</Count><PageCount>28</PageCount></ComicInfo>')
				?.number
		).toBeUndefined();
	});
});

describe('next linked issue', () => {
	it('chooses the lowest later issue from the same series and directory', () => {
		const folderId = 'local-comics';
		const source = {
			folderId,
			path: 'Absolute Batman/Absolute Batman 006 (2025) (Digital).cbz',
			size: 1,
			lastModified: 1
		};
		const entry = (path: string, id = folderId) => ({
			folderId: id,
			path,
			name: path.split('/').at(-1)!
		});
		const next = entry('Absolute Batman/Absolute Batman 007 (2025) (Digital).cbz');
		const catalog = [
			entry('Absolute Batman/Absolute Batman 010 (2026) (Digital).cbz'),
			entry('Absolute Batman/Absolute Batman 006 (alternate).cbr'),
			entry('Absolute Batman/Absolute Superman 007.cbz'),
			entry('Backups/Absolute Batman 007.cbz'),
			entry(next.path, 'other-library'),
			next
		];
		expect(getNextLinkedIssue(source, catalog)).toEqual({
			entry: next,
			label: 'Absolute Batman #7'
		});
		expect(getNextLinkedIssue({ ...source, path: next.path }, catalog.slice(1))).toBeUndefined();
	});

	it('uses embedded metadata for renamed files and respects conflicting series and volumes', () => {
		const folderId = 'local-comics';
		const source = { folderId, path: 'Batman/AbsBatmanSix.cbz', size: 1, lastModified: 1 };
		const next = {
			folderId,
			path: 'Batman/renamed.cbz',
			name: 'renamed.cbz',
			seriesMetadata: { series: 'Absolute Batman', number: 7, volume: 1 }
		};
		const catalog = [
			{
				...next,
				path: 'Batman/Absolute Batman 007.cbz',
				name: 'Absolute Batman 007.cbz',
				seriesMetadata: { series: 'Absolute Superman', number: 7, volume: 1 }
			},
			{
				...next,
				path: 'Batman/reboot.cbz',
				name: 'reboot.cbz',
				seriesMetadata: { series: 'Absolute Batman', number: 6.5, volume: 2 }
			},
			next
		];
		expect(
			getNextLinkedIssue(source, catalog, { series: 'Absolute Batman', number: 6, volume: 1 })
		).toEqual({ entry: next, label: 'Absolute Batman #7' });
		expect(getNextLinkedIssue(source, catalog)).toBeUndefined();
	});
});
