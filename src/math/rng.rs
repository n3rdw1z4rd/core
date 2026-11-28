use crate::math::hash32;

pub fn random_float(values: &[i32]) -> f64 {
    hash32mix(values) as f64 / 0x100000000_u64 as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_float_is_deterministic() {
        assert_eq!(random_float(42), random_float(42));
    }

    // #[test]
    // fn hash32_zero() {
    //     assert_eq!(hash32mix(0), 0);
    // }

    // #[test]
    // fn hash32_returns_unsigned_32_bit_value() {
    //     let result = hash32mix(-1);
    //     assert!(result <= u32::MAX);
    // }
}
