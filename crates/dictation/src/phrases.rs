//! TinyASR shows the words at once and finds where a phrase ends. A better but
//! slower model then writes the phrase from the same sound.
use super::{Report, line};
use harness_contracts::SpeechEvent;
use tinyasr::{Event, Word};

const RATE: f32 = 16_000.0;
/// This much quiet after a finished sentence ends the phrase.
const PAUSE: f32 = 0.7;
/// Sound kept around the words, since their times are not exact.
const MARGIN: f32 = 0.4;
/// A phrase ends here also without a pause. Whisper hears at most 30 seconds.
const LONG: f32 = 18.0;
const LONGEST: f32 = 25.0;
/// TinyASR may still finish words from this far back.
const KEEP: f32 = 40.0;

pub struct Phrases<R> {
    read: R,
    /// The sound from sample `start` on.
    sound: Vec<f32>,
    start: usize,
    words: Vec<Word>,
}

impl<R: FnMut(&[f32]) -> Option<String>> Phrases<R> {
    pub fn new(read: R) -> Self {
        Self {
            read,
            sound: vec![],
            start: 0,
            words: vec![],
        }
    }

    pub fn push(&mut self, sound: &[f32], events: Vec<Event>, report: &Report) {
        self.sound.extend_from_slice(sound);
        self.take(events, report);
        let Some(last) = self.words.last() else {
            let spare = self.sound.len().saturating_sub((KEEP * RATE) as usize);
            // Moving the sound for every packet would be wasteful.
            if spare > RATE as usize {
                self.drop_until(self.start + spare);
            }
            return;
        };
        let quiet = self.now() - last.end;
        let over = last.text.ends_with(['.', '?', '!', '…']) && quiet >= PAUSE;
        if over || last.end - self.words[0].start > LONG {
            self.write(report);
        }
    }

    pub fn finish(&mut self, events: Vec<Event>, report: &Report) {
        self.take(events, report);
        self.write(report);
    }

    fn now(&self) -> f32 {
        (self.start + self.sound.len()) as f32 / RATE
    }

    fn take(&mut self, events: Vec<Event>, report: &Report) {
        for event in events {
            match event {
                Event::Commit(words) => {
                    let (Some(first), Some(last)) = (self.words.first(), words.last()) else {
                        self.words.extend(words);
                        continue;
                    };
                    if last.end - first.start > LONGEST {
                        self.write(report);
                    }
                    self.words.extend(words);
                }
                Event::Partial { open, tail } => report(SpeechEvent::Partial {
                    text: line(self.words.iter().chain(&open).chain(&tail)),
                }),
                _ => {}
            }
        }
    }

    fn write(&mut self, report: &Report) {
        let words = std::mem::take(&mut self.words);
        let (Some(first), Some(last)) = (words.first(), words.last()) else {
            return;
        };
        // Without a pause, more sound would bring in the next word.
        let after = (self.now() - last.end).clamp(0.0, MARGIN);
        let after = if after < MARGIN { after / 2.0 } else { after };
        let at = |time: f32| ((time.max(0.0) * RATE) as usize).max(self.start) - self.start;
        let to = at(last.end + after).min(self.sound.len());
        let from = at(first.start - MARGIN).min(to);
        let text = (self.read)(&self.sound[from..to]).unwrap_or_else(|| line(&words));
        report(SpeechEvent::Sentence { text });
        self.drop_until(self.start + at(last.end + after / 2.0).min(self.sound.len()));
    }

    fn drop_until(&mut self, sample: usize) {
        self.sound.drain(..sample - self.start);
        self.start = sample;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn word(text: &str, start: f32, end: f32) -> Word {
        Word {
            text: text.into(),
            start,
            end,
            join: false,
        }
    }

    fn seconds(length: f32) -> Vec<f32> {
        vec![0.0; (length * RATE) as usize]
    }

    fn listener() -> (Report, Arc<Mutex<Vec<SpeechEvent>>>) {
        let heard = Arc::new(Mutex::new(vec![]));
        let into = heard.clone();
        (
            Arc::new(move |event| into.lock().unwrap().push(event)),
            heard,
        )
    }

    fn sentences(heard: &Mutex<Vec<SpeechEvent>>) -> Vec<String> {
        let heard = heard.lock().unwrap();
        heard
            .iter()
            .filter_map(|event| match event {
                SpeechEvent::Sentence { text } => Some(text.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn reads_a_phrase_once_when_a_pause_follows_its_sentence() {
        let (report, heard) = listener();
        let mut lengths = vec![];
        let mut phrases = Phrases::new(|sound: &[f32]| {
            lengths.push(sound.len() as f32 / RATE);
            Some("Rätt text.".into())
        });
        // Cut in the middle of a sentence: wait for the rest.
        phrases.push(
            &seconds(5.0),
            vec![Event::Commit(vec![word("rät", 1.0, 2.0)])],
            &report,
        );
        phrases.push(
            &seconds(0.1),
            vec![Event::Partial {
                open: vec![word("tekst", 2.0, 3.0)],
                tail: vec![],
            }],
            &report,
        );
        assert_eq!(
            heard.lock().unwrap().last(),
            Some(&SpeechEvent::Partial {
                text: "rät tekst".into()
            })
        );
        phrases.push(
            &seconds(0.1),
            vec![Event::Commit(vec![word("tekst.", 2.0, 5.0)])],
            &report,
        );
        assert!(sentences(&heard).is_empty());
        phrases.push(&seconds(0.6), vec![], &report);
        phrases.push(&seconds(5.0), vec![], &report);
        phrases.finish(vec![], &report);
        assert_eq!(sentences(&heard), ["Rätt text."]);
        assert_eq!(lengths.len(), 1);
        assert!((lengths[0] - 4.8).abs() < 0.01);
    }

    #[test]
    fn keeps_tinyasrs_words_when_the_better_model_hears_nothing() {
        let (report, heard) = listener();
        let mut phrases = Phrases::new(|_: &[f32]| None);
        phrases.push(&seconds(2.0), vec![], &report);
        phrases.finish(vec![Event::Commit(vec![word("Hej", 0.5, 1.0)])], &report);
        assert_eq!(sentences(&heard), ["Hej"]);
    }

    #[test]
    fn never_reads_silence_and_never_more_than_whisper_hears() {
        let (report, heard) = listener();
        let mut longest = 0;
        let mut phrases = Phrases::new(|sound: &[f32]| {
            longest = longest.max(sound.len());
            Some("x".into())
        });
        for _ in 0..200 {
            phrases.push(&seconds(1.0), vec![], &report);
        }
        assert!(phrases.sound.len() as f32 / RATE <= KEEP + 1.0);
        assert!(sentences(&heard).is_empty());
        for (from, to) in [(200.0, 215.0), (215.0, 234.0), (234.0, 235.0)] {
            let words = vec![word("ord", from, from + 0.5), word("ord", to - 0.5, to)];
            phrases.push(&seconds(to - from), vec![Event::Commit(words)], &report);
        }
        phrases.finish(vec![], &report);
        assert_eq!(sentences(&heard).len(), 3);
        assert!(longest as f32 / RATE < 30.0);
    }
}
