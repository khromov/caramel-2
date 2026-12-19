import { describe, expect, it } from 'vitest';
import { FILES, totalBytes } from '../caramel/hub';
import { FORMAT_ORDER, isAppleMobile, isLowMemory, recommendedFormat } from './studio.svelte';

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

describe('isAppleMobile', () => {
	const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1';
	const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Safari/605.1.15';
	const ANDROID = 'Mozilla/5.0 (Linux; Android 17; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
	it('detects iPhones and iPads, including iPadOS desktop-mode Safari', () => {
		expect(isAppleMobile(IPHONE, 'iPhone', 5)).toBe(true);
		expect(isAppleMobile(IPAD_DESKTOP, 'MacIntel', 5)).toBe(true);
	});
	it('leaves Macs and Android alone', () => {
		expect(isAppleMobile(IPAD_DESKTOP, 'MacIntel', 0)).toBe(false);
		expect(isAppleMobile(ANDROID, 'Linux armv81', 5)).toBe(false);
	});
	it('recommends Balanced on iPhone/iPad regardless of reported memory', () => {
		expect(recommendedFormat(undefined, true)).toBe('q4_k_m');
		expect(recommendedFormat(8, true)).toBe('q4_k_m');
		expect(recommendedFormat(undefined, false)).toBe('q8');
	});
});
