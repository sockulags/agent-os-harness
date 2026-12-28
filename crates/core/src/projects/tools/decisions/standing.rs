//! Scope is derived at UI submission, never from relay arguments or chat memory.
//! Match the entire statement. Quoting, qualifying or asking about it is different.
use regex::Regex;
use std::sync::LazyLock;

pub(super) fn project_merge(body: &str) -> bool {
    static STATEMENT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\A(?:",
            r"jag godkänner (?:all merge|alla mergar|alla merges|alla sammanslagningar)(?: i (?:det här )?projektet)? (?:framåt|framöver|från och med nu)|",
            r"jag godkänner alla (?:framtida|kommande) (?:mergar|merges|sammanslagningar)(?: i (?:det här )?projektet)?|",
            r"i approve all (?:future merges|merges (?:going forward|from now on))(?: in this project)?",
            r")[.!]?\z"
        )).unwrap()
    });
    STATEMENT.is_match(&body.split_whitespace().collect::<Vec<_>>().join(" "))
}

// Remove the standing statement from the live result for clear stops. Other
// restrictions remain in chronological order for the recipient to interpret.
pub(super) fn stops_merge(body: &str) -> bool {
    static STOP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\A(?:",
            r"(?:stopp|vänta|pausa|avvakta|avbryt|stop|pause|wait|hold)(?: nu| allt| all)?|",
            r"(?:jag )?(?:ångrar mig|återkallar allt|tar tillbaka det)|(?:glöm|stryk) det(?: där)?|",
            r"(?:i )?(?:revoke|withdraw) (?:it|everything)|cancel that|never mind|forget that|",
            r"(?:merga inte|inga fler mergar|sluta merga|do not merge|don't merge|no more merges)(?: tills vidare| until further notice)?|",
            r"(?:jag )?(?:återkallar?|drar tillbaka|tar tillbaka|upphäver) (?:mitt |det )?(?:generella |tidigare )?(?:merge)?godkännande(?:t)?(?: för (?:alla )?merg\w*)?|",
            r"(?:i )?(?:revoke|withdraw|rescind) (?:my |the )?(?:standing |previous )?(?:merge )?approval(?: for (?:all )?merges)?|",
            r"(?:pausa|stoppa|avvakta med) (?:alla )?(?:merge|mergar|sammanslagningar)|",
            r"(?:pause|stop) (?:all )?merges",
            r")[.!]?\z"
        )).unwrap()
    });
    STOP.is_match(&body.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// Before the recipient's first delivery, do not backfill an unrelated chat
/// transcript. Include limitations for the agent to apply to the specific PR.
pub(super) fn relevant_limit(body: &str) -> bool {
    static LIMIT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:merg\w*|sammanslag\w*|pr|pull request|godkänn\w*|tillstånd\w*|approval\w*|permis\w*|",
            r"åter\w*|drar tillbaka|tar tillbak\w*|ångrar|paus\w*|stop\w*|vänta|avvakta|avbryt|stryk|glöm|nej|inte|aldrig|endast|bara|utom|kräv\w*|fråga|",
            r"cancel\w*|withdraw\w*|revok\w*|rescind\w*|hold|wait|don't|not|never|only|except|require\w*|ask|unless|no|forget|ignore)\b"
        )).unwrap()
    });
    LIMIT.is_match(body)
}
