//! Stands in for GitHub CLI when the real app is driven by a script. `FAKE_GH` names a JSON file
//! with a list of `{"has": [words], "out": text}`: the first entry whose words are all among the
//! arguments answers. Every call is added to the same path with `.log` behind it.
use std::io::Write;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = std::env::var("FAKE_GH").expect("FAKE_GH names the answers");
    let mut log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(format!("{file}.log"))
        .expect("the log opens");
    writeln!(log, "{}", serde_json::json!(args)).expect("the log is written");
    let text = std::fs::read_to_string(&file).expect("the answers are readable");
    let answers: Vec<serde_json::Value> = serde_json::from_str(&text).expect("the answers parse");
    let answer = answers.iter().find(|answer| {
        answer["has"]
            .as_array()
            .is_some_and(|words| words.iter().all(|word| args.iter().any(|arg| word == arg)))
    });
    match answer.and_then(|answer| answer["out"].as_str()) {
        Some(out) => print!("{out}"),
        None => {
            eprintln!("no answer for {args:?}");
            std::process::exit(1);
        }
    }
}
