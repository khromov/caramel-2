import { describe, expect, it } from 'vitest';
import { FILES, totalBytes } from '../caramel/hub';
import { FORMAT_ORDER, isLowMemory, recommendedFormat } from './studio.svelte';

describe('recommendedFormat', () => {
	it('defaults to int8 when the browser does not report memory', () => {
		expect(recommendedFormat(undefined)).toBe('q8');
		expect(recommendedFormat(Number.NaN)).toBe('q8');
		expect(recommendedFormat(0)).toBe('q8');
	});
	it('maps navigator.deviceMemory buckets (powers of two, capped at 8) to formats', () => {
		expect(recommendedFormat(0.25)).toBe('q4_k_s');
		expect(recommendedFormat(0.5)).toBe('q4_k_s');
		expect(recommendedFormat(1)).toBe('q4_k_s');
		expect(recommendedFormat(2)).toBe('q4_k_m');
		expect(recommendedFormat(4)).toBe('q8');
		expect(recommendedFormat(8)).toBe('q8');
		expect(recommendedFormat(32)).toBe('q8');
	});
});

describe('hub files', () => {
	it('gives every format its own weights file, so a cached original never counts as a mixed preset', () => {
		const models = FORMAT_ORDER.map((f) => `${FILES[f].model.repo}@${FILES[f].model.revision}/${FILES[f].model.name}`);
		expect(new Set(models).size).toBe(FORMAT_ORDER.length);
	});
	it('downloads less for the smaller formats', () => {
		expect(totalBytes('q4_k_s')).toBeLessThan(totalBytes('q4_k_m'));
		expect(totalBytes('q4_k_m')).toBeLessThan(totalBytes('q8'));
		expect(totalBytes('q8')).toBeLessThan(totalBytes('bf16'));
	});
});

describe('isLowMemory', () => {
	it('is true only for reported 2 GiB or less', () => {
		expect(isLowMemory(undefined)).toBe(false);
		expect(isLowMemory(0)).toBe(false);
		expect(isLowMemory(Number.NaN)).toBe(false);
		expect(isLowMemory(0.5)).toBe(true);
		expect(isLowMemory(1)).toBe(true);
		expect(isLowMemory(2)).toBe(true);
		expect(isLowMemory(4)).toBe(false);
		expect(isLowMemory(8)).toBe(false);
	});
});
