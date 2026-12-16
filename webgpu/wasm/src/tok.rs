use std::cell::RefCell;
use tokenizers::Tokenizer;

thread_local! {
    static TOK: RefCell<Option<Tokenizer>> = const { RefCell::new(None) };
    static OUT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

/// Load tokenizer.json bytes. Returns 0 on success, 1 on error.
#[no_mangle]
pub unsafe extern "C" fn tok_load(ptr: *const u8, len: usize) -> u32 {
    let bytes = core::slice::from_raw_parts(ptr, len);
    match Tokenizer::from_bytes(bytes) {
        Ok(t) => {
            TOK.with(|c| *c.borrow_mut() = Some(t));
            0
        }
        Err(_) => 1,
    }
}

/// Encode UTF-8 text without special tokens. Returns the number of ids
/// (read them with `tok_ids_ptr`), or -1 on error.
#[no_mangle]
pub unsafe extern "C" fn tok_encode(ptr: *const u8, len: usize) -> i32 {
    let text = match core::str::from_utf8(core::slice::from_raw_parts(ptr, len)) {
        Ok(s) => s,
        Err(_) => return -1,
    };
    TOK.with(|c| {
        let guard = c.borrow();
        let Some(tok) = guard.as_ref() else { return -1 };
        match tok.encode(text, false) {
            Ok(enc) => OUT.with(|o| {
                let mut o = o.borrow_mut();
                o.clear();
                o.extend_from_slice(enc.get_ids());
                o.len() as i32
            }),
            Err(_) => -1,
        }
    })
}

/// Pointer to the ids written by the last `tok_encode` call.
#[no_mangle]
pub extern "C" fn tok_ids_ptr() -> *const u32 {
    OUT.with(|o| o.borrow().as_ptr())
}
