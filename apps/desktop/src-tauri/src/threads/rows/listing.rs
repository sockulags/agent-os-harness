use super::{Rows, Threads, changed_rows, refreshed, sidebar};
use harness_contracts::{ListVersion, ThreadList};
use harness_core::thread_list::Listed;

/// The list for a page. Revisions are given while the rows are locked, so that two pages reading at
/// once cannot put an older list after a newer one.
pub(in crate::threads) fn listed(
    threads: &Threads,
    ids: &[String],
    held: Option<&ListVersion>,
) -> Result<ThreadList, String> {
    let Some(held) = held else {
        return changed_rows(threads, ids).map(ThreadList::Rows);
    };
    let (mut cache, fold) = refreshed(threads, ids)?;
    let Rows {
        entries, listed, ..
    } = &mut *cache;
    for entry in entries.values_mut() {
        entry.row.fold(&fold);
    }
    let rows = sidebar::sorted(
        entries
            .values()
            .filter(|entry| !entry.row.meta.archived)
            .map(|entry| &entry.row)
            .collect(),
    );
    let listed = match listed {
        Some(listed) => listed,
        None => listed.insert(Listed::new(run()?)),
    };
    Ok(ThreadList::Update(listed.answer(&rows, held)))
}

fn run() -> Result<String, String> {
    let mut bytes = [0; 8];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(format!("{:016x}", u64::from_ne_bytes(bytes)))
}
