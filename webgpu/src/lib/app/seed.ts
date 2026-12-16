/** A fresh random seed, small enough to read and type (0 to 999,999). */
export function randomSeed(): number {
	const u = new Uint32Array(1);
	crypto.getRandomValues(u);
	return u[0] % 1_000_000;
}
