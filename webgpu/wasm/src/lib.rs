mod rng;
mod tok;

/// Randomness for hash-map seeds (ahash) and, in principle, BPE dropout (disabled here).
/// A fixed SplitMix64 stream: deterministic, and well mixed. All-zero seeds would make
/// ahash degenerate and the tokenizer's merge table take seconds to build.
#[no_mangle]
unsafe extern "Rust" fn __getrandom_v03_custom(dest: *mut u8, len: usize) -> Result<(), getrandom::Error> {
    static mut STATE: u64 = 0x9E37_79B9_7F4A_7C15;
    let out = core::slice::from_raw_parts_mut(dest, len);
    for chunk in out.chunks_mut(8) {
        STATE = STATE.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = STATE;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        chunk.copy_from_slice(&z.to_le_bytes()[..chunk.len()]);
    }
    Ok(())
}

/// Allocate `len` bytes in WASM memory for the host to write into.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// Free a buffer previously returned by `alloc` (or by an export that hands out memory).
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}
