//! Finds the pauses in what the microphone hears.

pub const RATE: usize = 16_000;
/// A tenth of a second.
const FRAME: usize = RATE / 10;
/// Kept from before the voice was noticed, so the first sound is not cut.
const LEAD: usize = 3;
/// This much quiet ends an utterance.
const PAUSE: usize = 5;
/// One loud frame alone is a click or a key.
const SHORTEST: usize = 2;
/// Someone who does not pause is cut at the quietest place near the end.
const LONGEST: usize = 120;
const SEARCH: usize = 40;
/// No room is quieter than this in practice, and speech is louder.
const LEAST: f32 = 0.006;
const LOUDEST_ROOM: f32 = 0.02;

#[derive(Debug, PartialEq)]
pub enum Cut {
    Began,
    /// The sound of the utterance, or nothing when it was only a click.
    Ended(Option<Vec<i16>>),
    /// The first part of an utterance that goes on.
    Split(Vec<i16>),
}

pub struct Cutter {
    rest: Vec<i16>,
    /// Whole frames: the utterance, or the lead before the next one.
    sound: Vec<i16>,
    levels: Vec<f32>,
    speaking: bool,
    loud: usize,
    quiet: usize,
    /// How loud the room is. It follows quiet at once and noise slowly.
    room: f32,
}

impl Default for Cutter {
    fn default() -> Self {
        Self {
            rest: Vec::new(),
            sound: Vec::new(),
            levels: Vec::new(),
            speaking: false,
            loud: 0,
            quiet: 0,
            room: 0.002,
        }
    }
}

impl Cutter {
    pub fn push(&mut self, samples: &[i16]) -> Vec<Cut> {
        self.rest.extend_from_slice(samples);
        let mut cuts = Vec::new();
        while self.rest.len() >= FRAME {
            let frame: Vec<i16> = self.rest.drain(..FRAME).collect();
            self.frame(&frame, &mut cuts);
        }
        cuts
    }

    /// The utterance so far.
    pub fn so_far(&self) -> Option<&[i16]> {
        (self.speaking && self.loud >= SHORTEST).then_some(self.sound.as_slice())
    }

    pub fn finish(&mut self) -> Option<Cut> {
        self.speaking.then(|| self.end())
    }

    fn frame(&mut self, frame: &[i16], cuts: &mut Vec<Cut>) {
        let level = level(frame);
        self.room = level.min(self.room * 1.01).clamp(0.0005, LOUDEST_ROOM);
        let voice = level > (self.room * 3.0).max(LEAST);
        self.sound.extend_from_slice(frame);
        self.levels.push(level);
        if !self.speaking {
            if !voice {
                self.keep_last(LEAD);
                return;
            }
            self.speaking = true;
            cuts.push(Cut::Began);
        }
        if voice {
            self.loud += 1;
            self.quiet = 0;
        } else {
            self.quiet += 1;
        }
        if self.quiet >= PAUSE {
            cuts.push(self.end());
        } else if self.levels.len() >= LONGEST {
            // The rest is read on its own.
            let from = self.levels.len() - SEARCH;
            let at = (from..self.levels.len())
                .min_by(|a, b| self.levels[*a].total_cmp(&self.levels[*b]))
                .unwrap_or(from);
            let sound = self.sound.split_off(at * FRAME);
            let levels = self.levels.split_off(at);
            cuts.push(Cut::Split(std::mem::replace(&mut self.sound, sound)));
            self.loud = levels.len();
            self.levels = levels;
        }
    }

    fn end(&mut self) -> Cut {
        let enough = self.loud >= SHORTEST;
        let sound = std::mem::take(&mut self.sound);
        self.levels.clear();
        self.speaking = false;
        self.loud = 0;
        self.quiet = 0;
        Cut::Ended(enough.then_some(sound))
    }

    fn keep_last(&mut self, frames: usize) {
        let extra = self.levels.len().saturating_sub(frames);
        self.levels.drain(..extra);
        self.sound.drain(..extra * FRAME);
    }
}

fn level(frame: &[i16]) -> f32 {
    let sum: f32 = frame
        .iter()
        .map(|sample| (f32::from(*sample) / 32768.0).powi(2))
        .sum();
    (sum / frame.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frames: usize, height: i16) -> Vec<i16> {
        (0..frames * FRAME)
            .map(|at| if at % 20 < 10 { height } else { -height })
            .collect()
    }

    fn ended(cuts: &[Cut]) -> Vec<Option<usize>> {
        cuts.iter()
            .filter_map(|cut| match cut {
                Cut::Ended(sound) => Some(sound.as_ref().map(|sound| sound.len() / FRAME)),
                Cut::Split(sound) => Some(Some(sound.len() / FRAME)),
                Cut::Began => None,
            })
            .collect()
    }

    #[test]
    fn a_pause_ends_an_utterance_and_keeps_its_first_sound() {
        let mut cutter = Cutter::default();
        // Packets need not match the frames.
        let sound = [
            tone(10, 20),
            tone(12, 3000),
            tone(10, 20),
            tone(4, 3000),
            tone(6, 20),
        ]
        .concat();
        let cuts: Vec<Cut> = sound
            .chunks(700)
            .flat_map(|part| cutter.push(part))
            .collect();
        assert_eq!(
            ended(&cuts),
            [Some(LEAD + 12 + PAUSE), Some(LEAD + 4 + PAUSE)]
        );
        assert_eq!(cuts[0], Cut::Began);
        assert_eq!(cuts.len(), 4);
    }

    #[test]
    fn a_click_is_not_speech() {
        let mut cutter = Cutter::default();
        let cuts = cutter.push(&[tone(5, 20), tone(1, 9000), tone(8, 20)].concat());
        assert_eq!(ended(&cuts), [None]);
    }

    #[test]
    fn a_steady_noise_becomes_the_room() {
        let mut cutter = Cutter::default();
        cutter.push(&tone(600, 400));
        assert!(cutter.push(&tone(60, 400)).is_empty());
        assert_eq!(cutter.push(&tone(3, 6000)), [Cut::Began]);
    }

    #[test]
    fn long_speech_is_cut_where_it_is_quietest_without_losing_sound() {
        let mut cutter = Cutter::default();
        let mut cuts = cutter.push(&[tone(100, 3000), tone(1, 700), tone(40, 3000)].concat());
        assert_eq!(cuts, [Cut::Began, Cut::Split(tone(100, 3000))]);
        cuts.extend(cutter.finish());
        assert_eq!(ended(&cuts), [Some(100), Some(41)]);
    }
}
