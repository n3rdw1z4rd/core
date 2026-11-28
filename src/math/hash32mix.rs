pub fn hash32mix(n: i32) -> u32 {
    let mut n = n as u32;

    n ^= n >> 16;
    n = n.wrapping_mul(0x85ebca6b);

    n ^= n >> 13;
    n = n.wrapping_mul(0xc2b2ae35);

    n ^= n >> 16;

    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash32_is_deterministic() {
        assert_eq!(hash32mix(42), hash32mix(42));
    }

    #[test]
    fn hash32_zero() {
        assert_eq!(hash32mix(0), 0);
    }

    #[test]
    fn hash32_returns_unsigned_32_bit_value() {
        let result = hash32mix(-1);
        assert!(result <= u32::MAX);
    }
}
