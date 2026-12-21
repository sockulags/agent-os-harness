//! Measure a fresh tree stamp on each of three linked worktrees. No cache.
use harness_core::run_gate::tree_stamp;
use std::{path::PathBuf,thread,time::Instant};
#[test]
fn parallel_stamps() {
    let dir=PathBuf::from(std::env::var_os("STAMP_PROJECTS").unwrap());
    let begin=Instant::now();
    let jobs:Vec<_>=(0..3).map(|i|{
        let path=dir.join(format!("copy-{i}"));
        thread::spawn(move || tree_stamp(&path).expect("valid Git checkout"))
    }).collect();
    let stamps:Vec<_>=jobs.into_iter().map(|t|t.join().unwrap()).collect();
    let time=begin.elapsed().as_secs_f64()*1000.;
    assert!(stamps[0]!=stamps[1] && stamps[1]!=stamps[2] && stamps[2]!=stamps[0]);
    println!("STAMPS {time} {}",stamps.join(" "));
}
