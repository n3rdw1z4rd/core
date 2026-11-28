use crate::math::hash32mix;

pub fn random_float(values: &[i32]) -> f64 {
    hash32mix(values) as f64 / 0x100000000_u64 as f64
}
