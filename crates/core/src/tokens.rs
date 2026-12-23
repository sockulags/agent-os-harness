//! What each finished turn used: one line per answered prompt in `<Harness home>/token-use/`.
//!
//! Each UTC day has its own file, so rotation removes whole files and never rewrites a line.
//! Lines are only written when a provider answers a prompt. Replaying a session adds none.

use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use harness_acp::schema as acp;
use harness_contracts::{ModelTokens, ProviderTokens, ThreadTokens, TokenCount, TokenSummary};
use serde::{Deserialize, Serialize};

use crate::clock;
use crate::ledger::{LedgerError, ThreadStore};

const FOLDER: &str = "token-use";
const KEEP_DAYS: u64 = 90;
const DAY: u64 = 86_400_000;
const HEAVIEST: usize = 5;

/// The first adapter versions, by package, whose prompt response counts one whole turn.
/// Checked in their source: claude-agent-acp starts its sum over for each prompt, and codex-acp
/// subtracts the thread's total at the start of the prompt. Before 2.3 codex-acp gave only the
/// turn's last model request. ACP itself describes the numbers both as per turn and per session.
const PER_TURN: [(&str, (u32, u32)); 2] = [
    ("@agentclientprotocol/claude-agent-acp", (0, 30)),
    ("@agentclientprotocol/codex-acp", (2, 3)),
];

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    at: String,
    provider: String,
    model: Option<String>,
    /// `main` or the worker's role.
    role: String,
    thread: String,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    /// The adapter gave numbers, but not known to be for one turn, so they are not here.
    #[serde(default)]
    unclear: bool,
}

/// Writes the lines of one agent in one thread.
#[derive(Clone)]
pub struct TokenLedger {
    home: PathBuf,
    thread: String,
    per_turn: bool,
    model: Option<String>,
}

impl TokenLedger {
    pub fn new(home: &Path, thread: &str) -> Self {
        Self {
            home: home.to_path_buf(),
            thread: thread.to_owned(),
            per_turn: false,
            model: None,
        }
    }

    /// An agent process started; what it says about itself decides whether its numbers count.
    pub(crate) fn started(&mut self, initialized: &acp::InitializeResponse) {
        self.model = None;
        self.per_turn = initialized
            .agent_info
            .as_ref()
            .is_some_and(|info| counts_per_turn(&info.name, &info.version));
    }

    /// The model the session runs on now, if its options tell.
    pub(crate) fn runs_on(&mut self, options: &[acp::SessionConfigOption]) {
        let (models, current) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::Model);
        if let Some(id) = current {
            let named = models.into_iter().find(|model| model.id == id);
            self.model = Some(named.map_or(id, |model| model.name));
        }
    }

    /// The provider answered a prompt. A failed write reaches the log and nothing else.
    pub(crate) fn turn_ended(&self, provider: &str, role: &str, usage: Option<&acp::Usage>) {
        // Claude's adapter answers a turn it could not count, such as a cancelled one, with zeros.
        let reported = usage.filter(|usage| usage.input_tokens > 0 || usage.output_tokens > 0);
        let counted = reported.filter(|_| self.per_turn);
        let now = clock::now_millis();
        let row = Row {
            at: utc(now),
            provider: provider.to_owned(),
            model: self.model.clone(),
            role: role.to_owned(),
            thread: self.thread.clone(),
            input_tokens: counted.map(|usage| usage.input_tokens),
            output_tokens: counted.map(|usage| usage.output_tokens),
            unclear: reported.is_some() && counted.is_none(),
        };
        if let Err(error) = append(&self.home, &row, now) {
            crate::log::note(format!("Could not record a turn's tokens: {error}"));
        }
    }
}

fn counts_per_turn(package: &str, version: &str) -> bool {
    let mut parts = version.split('.').map(|part| part.parse::<u32>().ok());
    let (Some(Some(major)), Some(Some(minor))) = (parts.next(), parts.next()) else {
        return false;
    };
    PER_TURN
        .iter()
        .any(|(name, first)| *name == package && (major, minor) >= *first)
}

fn utc(millis: u64) -> String {
    clock::format_utc(millis / 1000, (millis % 1000) as u32)
}

/// The name of the file a moment's lines are in. Names sort by date.
fn file_name(millis: u64) -> String {
    format!("{}.jsonl", &utc(millis)[..10])
}

fn append(home: &Path, row: &Row, now: u64) -> std::io::Result<()> {
    static WRITE: Mutex<()> = Mutex::new(());
    let _write = WRITE.lock().unwrap_or_else(PoisonError::into_inner);
    let folder = home.join(FOLDER);
    std::fs::create_dir_all(&folder)?;
    let path = folder.join(file_name(now));
    let new_day = !path.exists();
    let mut file = std::fs::File::options()
        .create(true)
        .read(true)
        .append(true)
        .open(&path)?;
    let mut line = serde_json::to_string(row)? + "\n";
    // A line cut short by a crash must not take this one with it.
    if file.metadata()?.len() > 0 {
        let mut last = [0];
        file.seek(SeekFrom::End(-1))?;
        file.read_exact(&mut last)?;
        if last != *b"\n" {
            line.insert(0, '\n');
        }
    }
    file.write_all(line.as_bytes())?;
    if new_day && let Err(error) = rotate(&folder, now) {
        crate::log::note(format!("Could not remove old token counts: {error}"));
    }
    Ok(())
}

/// Our own files, by name. Anything else in the folder is left alone.
fn days(folder: &Path) -> std::io::Result<Vec<String>> {
    let entries = match std::fs::read_dir(folder) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    Ok(entries
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| {
            name.strip_suffix(".jsonl").is_some_and(|day| {
                day.len() == 10 && day.bytes().all(|c| c.is_ascii_digit() || c == b'-')
            })
        })
        .collect())
}

fn rotate(folder: &Path, now: u64) -> std::io::Result<()> {
    let first = file_name(now.saturating_sub((KEEP_DAYS - 1) * DAY));
    for name in days(folder)?.into_iter().filter(|name| *name < first) {
        std::fs::remove_file(folder.join(name))?;
    }
    Ok(())
}

fn add(count: &mut TokenCount, row: &Row) {
    count.turns += 1;
    match (row.input_tokens, row.output_tokens) {
        (Some(input), Some(output)) => {
            count.input = count.input.saturating_add(input);
            count.output = count.output.saturating_add(output);
        }
        _ if row.unclear => count.unclear += 1,
        _ => count.unreported += 1,
    }
}

fn total(count: &TokenCount) -> u64 {
    count.input.saturating_add(count.output)
}

/// What turns used since `today` and since `week`, in milliseconds since 1970. The caller says
/// when the user's days start, so the time zone stays out of here.
pub fn summary(home: &Path, today: u64, week: u64) -> Result<TokenSummary, String> {
    let folder = home.join(FOLDER);
    let first = file_name(week);
    let mut models: BTreeMap<(String, Option<String>), ModelTokens> = BTreeMap::new();
    let mut threads: BTreeMap<String, TokenCount> = BTreeMap::new();
    let mut skipped = 0;
    let names = days(&folder).map_err(|error| format!("{}: {error}", folder.display()))?;
    for name in names.into_iter().filter(|name| *name >= first) {
        let path = folder.join(name);
        let text = std::fs::read(&path).map_err(|error| format!("{}: {error}", path.display()))?;
        for line in text.split(|byte| *byte == b'\n') {
            if line.trim_ascii().is_empty() {
                continue;
            }
            let row = serde_json::from_slice::<Row>(line).ok();
            let Some((at, row)) =
                row.and_then(|row| Some((clock::parse_utc_millis(&row.at)?, row)))
            else {
                skipped += 1;
                continue;
            };
            if at < week {
                continue;
            }
            let model = models
                .entry((row.provider.clone(), row.model.clone()))
                .or_insert_with(|| ModelTokens {
                    model: row.model.clone(),
                    today: TokenCount::default(),
                    week: TokenCount::default(),
                });
            add(&mut model.week, &row);
            if at >= today {
                add(&mut model.today, &row);
            }
            add(threads.entry(row.thread.clone()).or_default(), &row);
        }
    }
    let mut providers: Vec<ProviderTokens> = Vec::new();
    for ((provider, _), model) in models {
        match providers
            .last_mut()
            .filter(|last| last.provider == provider)
        {
            Some(last) => last.models.push(model),
            None => providers.push(ProviderTokens {
                provider,
                models: vec![model],
            }),
        }
    }
    for provider in &mut providers {
        provider
            .models
            .sort_by_key(|model| Reverse(total(&model.week)));
    }
    Ok(TokenSummary {
        providers,
        threads: heaviest(home, threads),
        skipped,
    })
}

fn heaviest(home: &Path, threads: BTreeMap<String, TokenCount>) -> Vec<ThreadTokens> {
    let mut threads: Vec<_> = threads
        .into_iter()
        .filter(|(_, count)| total(count) > 0)
        .collect();
    threads.sort_by_key(|(_, count)| Reverse(total(count)));
    threads.truncate(HEAVIEST);
    let store = ThreadStore::new(home.join("threads"));
    threads
        .into_iter()
        .map(|(id, week)| {
            let meta = store.meta(&id);
            ThreadTokens {
                deleted: matches!(meta, Err(LedgerError::NoThread(_))),
                title: meta.ok().map(|meta| meta.title),
                id,
                week,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests;
