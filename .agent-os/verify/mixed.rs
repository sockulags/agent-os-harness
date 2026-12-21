use harness_core::worktree::checkout_in_use;
use std::{path::PathBuf, time::Instant};
fn main() {
    let roots: Vec<_> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    assert_eq!(roots.len(), 4);
    let slots = [roots[0].as_path(), roots[1].as_path(), roots[2].as_path()];
    for i in 0..23 {
        let start = Instant::now();
        for dir in slots.iter().rev() {
            assert!(checkout_in_use(dir, &slots).unwrap());
        }
        let held = start.elapsed();
        let start = Instant::now();
        assert!(!checkout_in_use(&roots[3], &slots).unwrap());
        println!(
            "{} {} {}",
            i,
            held.as_secs_f64() * 1000.0,
            start.elapsed().as_secs_f64() * 1000.0
        );
    }
}
