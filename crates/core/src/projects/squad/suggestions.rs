use harness_contracts::{SquadRole, SquadSelection, SquadState};

/// Local hints only. Only match roles in this project's saved defaults.
pub fn suggest(state: SquadState, message: &str) -> SquadSelection {
    let lower = message.trim().to_lowercase();
    let words: Vec<_> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let mut roles = Vec::new();
    if !lower.starts_with('/') && actionable(&words, lower.ends_with('?')) {
        for role in state.defaults {
            if relevant(&role, &words) {
                roles.push(role);
            }
        }
    }
    SquadSelection {
        revision: state.revision,
        roles,
        save_default: false,
    }
}

fn actionable(words: &[&str], question: bool) -> bool {
    let body = match words {
        ["can" | "could" | "would" | "will", "you", rest @ ..]
        | ["kan" | "skulle", "du", rest @ ..] => rest,
        _ if question => return false,
        _ => words,
    };
    let Some(first) = body.first() else {
        return false;
    };
    ![
        "how",
        "what",
        "when",
        "why",
        "where",
        "which",
        "who",
        "is",
        "are",
        "does",
        "did",
        "hur",
        "vad",
        "när",
        "varför",
        "var",
        "vilka",
        "vilken",
        "vem",
        "är",
        "har",
        "explain",
        "describe",
        "tell",
        "förklara",
        "beskriv",
        "berätta",
    ]
    .contains(first)
}

fn relevant(role: &SquadRole, words: &[&str]) -> bool {
    let task = role.task.to_lowercase();
    let name = role.name.to_lowercase();
    words.iter().enumerate().any(|(i, &word)| {
        let prev = i.checked_sub(1).map(|index| words[index]);
        if matches!(
            prev,
            Some("inte" | "utan" | "ingen" | "inga" | "no" | "not" | "without" | "skip" | "t")
        ) || words.get(i + 1) == Some(&"inte")
        {
            return false;
        }
        if word == name {
            return true;
        }
        // Avoid treating "review the change" or "test the build" as implementation requests.
        let noun = matches!(
            prev,
            Some("a" | "the" | "this" | "that" | "my" | "our" | "your")
        );
        match task.as_str() {
            "builder" => {
                !noun
                    && [
                        "builder",
                        "build",
                        "create",
                        "implement",
                        "add",
                        "fix",
                        "update",
                        "change",
                        "refactor",
                        "develop",
                        "remove",
                        "write",
                        "design",
                        "bygg",
                        "bygga",
                        "skapa",
                        "implementera",
                        "lägg",
                        "fixa",
                        "uppdatera",
                        "ändra",
                        "rätta",
                        "utveckla",
                        "skriv",
                        "designa",
                    ]
                    .contains(&word)
            }
            "reviewer" => [
                "reviewer",
                "review",
                "audit",
                "inspect",
                "check",
                "critique",
                "granska",
                "kontrollera",
                "utvärdera",
                "inspektera",
                "kodgranskning",
            ]
            .contains(&word),
            "researcher" => [
                "researcher",
                "research",
                "investigate",
                "explore",
                "compare",
                "analyze",
                "analyse",
                "find",
                "survey",
                "undersök",
                "utred",
                "utforska",
                "jämför",
                "analysera",
                "hitta",
                "kartlägg",
                "sök",
            ]
            .contains(&word),
            "tester" => [
                "tester",
                "test",
                "tests",
                "testing",
                "verify",
                "validate",
                "qa",
                "testa",
                "verifiera",
                "validera",
                "enhetstester",
                "regressionstester",
            ]
            .contains(&word),
            _ => task.split(|c: char| !c.is_alphanumeric()).any(|w| {
                w.len() > 2
                    && (w == word
                        || matches!(w, "tests" | "test" | "testing") && word.starts_with("test")
                        || w == "mobile"
                            && matches!(word, "mobil" | "mobilen" | "iphone" | "ios" | "android"))
            }),
        }
    })
}
