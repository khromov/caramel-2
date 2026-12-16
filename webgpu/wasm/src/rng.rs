//! Bit-compatible port of `mx.random.seed(s)` followed by `mx.random.normal(shape, dtype)`
//! (MLX 0.32.5, Metal backend). See mlx/random.cpp, backend/metal/kernels/{random.metal,erf.h}.

const ROT: [[u32; 4]; 2] = [[13, 15, 26, 6], [17, 29, 16, 24]];

fn threefry2x32(key: (u32, u32), count: (u32, u32)) -> (u32, u32) {
    let ks = [key.0, key.1, key.0 ^ key.1 ^ 0x1BD1_1BDA];
    let mut x = count.0.wrapping_add(ks[0]);
    let mut y = count.1.wrapping_add(ks[1]);
    for i in 0..5usize {
        for &r in &ROT[i % 2] {
            x = x.wrapping_add(y);
            y = y.rotate_left(r);
            y ^= x;
        }
        x = x.wrapping_add(ks[(i + 1) % 3]);
        y = y.wrapping_add(ks[(i + 2) % 3]).wrapping_add(i as u32 + 1);
    }
    (x, y)
}

/// `random::bits(shape, 4, key)` for one key: `n` u32 words in MLX's half-split counter layout.
fn bits(key: (u32, u32), n: usize, out: &mut [u32]) {
    let half = n / 2;
    let odd = n % 2;
    let grid = half + odd;
    for y in 0..grid {
        let drop_last = odd == 1 && y == half;
        let (a, b) = threefry2x32(key, (y as u32, if drop_last { 0 } else { (y + grid) as u32 }));
        out[y] = a;
        if !drop_last {
            out[y + grid] = b;
        }
    }
}

/// KeySequence::next(): split the key into two and keep the first as the new state.
fn split_next(key: (u32, u32)) -> ((u32, u32), (u32, u32)) {
    let mut w = [0u32; 4];
    bits(key, 4, &mut w);
    ((w[0], w[1]), (w[2], w[3]))
}

/// MLX Metal erfinv (Giles' approximation), with exact single-precision FMAs.
fn erfinv(a: f32) -> f32 {
    let t = a.mul_add(0.0 - a, 1.0).ln();
    let p;
    if t.abs() > 6.125 {
        let mut q = 3.036_975_67e-10f32;
        for c in [2.932_431_01e-8f32, 1.221_503_34e-6, 2.841_089_55e-5, 3.935_529_68e-4,
                  3.026_988_12e-3, 4.831_857_98e-3, -2.646_461_43e-1, 8.400_164_84e-1] {
            q = q.mul_add(t, c);
        }
        p = q;
    } else {
        let mut q = 5.438_778_32e-9f32;
        for c in [1.432_854_48e-7f32, 1.227_747_93e-6, 1.129_636_26e-7, -5.615_307_60e-5,
                  -1.476_976_32e-4, 2.314_686_78e-3, 1.153_925_81e-2, -2.320_154_76e-1,
                  8.862_268_92e-1] {
            q = q.mul_add(t, c);
        }
        p = q;
    }
    a * p
}

fn f32_to_bf16_bits(x: f32) -> u16 {
    let u = x.to_bits();
    if x.is_nan() {
        return ((u >> 16) | 0x40) as u16;
    }
    let rounding = 0x7FFF + ((u >> 16) & 1);
    (u.wrapping_add(rounding) >> 16) as u16
}

fn bf16_to_f32(b: u16) -> f32 {
    f32::from_bits((b as u32) << 16)
}

/// `mx.random.seed(seed); mx.random.normal((n,), dtype=bfloat16)` as raw bf16 bits.
/// `seed` is split into hi/lo 32-bit words like MLX's `random::key`.
#[no_mangle]
pub unsafe extern "C" fn mlx_normal_bf16(seed_hi: u32, seed_lo: u32, n: usize, out: *mut u16) {
    let out = core::slice::from_raw_parts_mut(out, n);
    let (_, sub) = split_next((seed_hi, seed_lo));
    let mut words = vec![0u32; n];
    bits(sub, n, &mut words);
    let upper = f32::from_bits(1.0f32.to_bits() - 1); // nextafter(1, 0)
    let lo = -upper; // nextafter(-1, 0)
    let range = 1.0f32 - lo; // rounds to 2.0 in f32, as in MLX
    let sqrt2 = bf16_to_f32(f32_to_bf16_bits(core::f32::consts::SQRT_2));
    for (o, &w) in out.iter_mut().zip(words.iter()) {
        let u = (w as f32 / 4_294_967_295u32 as f32).min(upper);
        let s = range * u + lo;
        let e = bf16_to_f32(f32_to_bf16_bits(erfinv(s)));
        *o = f32_to_bf16_bits(sqrt2 * e);
    }
}
