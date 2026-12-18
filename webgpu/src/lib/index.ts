// Public API of the Caramel-2 WebGPU runtime.
export { loadEngine, isCached, clearCache, REPO, REVISION, FILES } from './caramel/hub';
export {
	CaramelEngine,
	SAMPLE_RATE,
	type SpeakRequest,
	type SpeakEvent,
	type SpeakStats,
	type PerfOpts,
	type VocMode,
	type Q8Mode
} from './caramel/engine';
export { VOICES, STYLES, type Style, type Voice } from './caramel/text';
export { masterAudio } from './caramel/master';
export { encodeWav } from './caramel/wav';
export { scoreCandidateDetailed, type ScoreBreakdown } from './caramel/score';
