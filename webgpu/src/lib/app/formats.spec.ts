import { describe, expect, it } from 'vitest';
import { FILES, totalBytes } from '../caramel/hub';
import { FORMAT_ORDER, recommendedFormat } from './studio.svelte';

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
		expect(recommendedFormat(2)).toBe('q4_k_s');
		expect(recommendedFormat(4)).toBe('q4_k_m');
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
