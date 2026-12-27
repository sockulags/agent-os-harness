//! Tells a page only what changed in its thread list. Every viewer names the revision it holds,
//! so a lost answer or another viewer's reads never leave a gap.
use std::collections::{HashMap, HashSet};

use harness_contracts::{ListUpdate, ListVersion, ThreadRow};

/// One row as pages know it. None when the thread left the list.
struct Known {
    revision: u32,
    row: Option<ThreadRow>,
}

pub struct Listed {
    version: ListVersion,
    known: HashMap<String, Known>,
}

impl Listed {
    /// `run` must differ for every start of the app, as revisions begin again.
    pub fn new(run: String) -> Self {
        Self {
            version: ListVersion {
                list: run,
                revision: 0,
            },
            known: HashMap::new(),
        }
    }

    /// `rows` is the whole list, sorted. Comparing all of it means that no way of changing a row
    /// has to announce itself here.
    pub fn answer(&mut self, rows: &[&ThreadRow], held: &ListVersion) -> ListUpdate {
        self.learn(rows);
        let base = (held.list == self.version.list && held.revision <= self.version.revision)
            .then_some(held.revision)
            .filter(|&revision| revision != 0);
        let newer = |id: &str| base.is_none_or(|base| self.known[id].revision > base);
        let (places, changed): (Vec<_>, Vec<_>) = rows
            .iter()
            .enumerate()
            .filter(|(_, row)| newer(&row.meta.id))
            .map(|(place, row)| (place, (*row).clone()))
            .unzip();
        let mut removed: Vec<_> = self
            .known
            .iter()
            .filter(|(id, known)| base.is_some() && known.row.is_none() && newer(id))
            .map(|(id, _)| id.clone())
            .collect();
        removed.sort();
        ListUpdate {
            version: self.version.clone(),
            total: rows.len(),
            removed,
            places: if base.is_some() { places } else { Vec::new() },
            base,
            rows: changed,
        }
    }

    fn learn(&mut self, rows: &[&ThreadRow]) {
        let revision = self.version.revision + 1;
        let mut changed = self.version.revision == 0;
        for row in rows {
            let id = &row.meta.id;
            if self.known.get(id).and_then(|known| known.row.as_ref()) != Some(*row) {
                let row = Some((*row).clone());
                self.known.insert(id.clone(), Known { revision, row });
                changed = true;
            }
        }
        let present: HashSet<_> = rows.iter().map(|row| row.meta.id.as_str()).collect();
        for (id, known) in &mut self.known {
            if known.row.is_some() && !present.contains(id.as_str()) {
                *known = Known {
                    revision,
                    row: None,
                };
                changed = true;
            }
        }
        if changed {
            self.version.revision = revision;
        }
    }
}

#[cfg(test)]
mod tests;
