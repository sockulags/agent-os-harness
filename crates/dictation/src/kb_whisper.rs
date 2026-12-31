//! KB-Whisper small, compressed to 4 bits and read by whisper.cpp on the processor.
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
    install_logging_hooks,
};

const RATE: usize = 16_000;
/// Samples for each step of the encoder, and how many steps its whole window has.
const STEP: usize = 320;
const WINDOW: usize = 1500;
/// Without some room after the speech the model repeats itself more often.
const ROOM: usize = 256;
/// Shorter sound than this has no word, and whisper.cpp refuses it.
const SHORTEST: usize = RATE / 5;

pub struct KbWhisper {
    context: WhisperContext,
    state: WhisperState,
}

impl KbWhisper {
    pub fn load(model: &[u8]) -> Result<Self, String> {
        // whisper.cpp is built for these and would crash without them.
        #[cfg(target_arch = "x86_64")]
        if !(is_x86_feature_detected!("avx2")
            && is_x86_feature_detected!("fma")
            && is_x86_feature_detected!("f16c")
            && is_x86_feature_detected!("bmi2"))
        {
            return Err("This computer's processor cannot run KB-Whisper. Choose TinyASR in Settings, General, Dictation.".into());
        }
        install_logging_hooks();
        let mut options = WhisperContextParameters::default();
        // Flash attention in whisper.cpp 1.8.3 also attends to the padding, which
        // doubles the errors in a short window. Fixed upstream in #4127.
        options.use_gpu(false).flash_attn(false);
        let failed = |_| "Could not load KB-Whisper.".to_owned();
        let context =
            WhisperContext::new_from_buffer_with_params(model, options).map_err(failed)?;
        let state = context.create_state().map_err(failed)?;
        Ok(Self { context, state })
    }

    /// Nothing when the model hears no words or fails.
    pub fn read(&mut self, sound: &[f32], prompt: &str) -> Option<String> {
        if sound.len() < SHORTEST {
            return None;
        }
        let window = (sound.len().div_ceil(STEP) + ROOM).min(WINDOW);
        let most = sound.len() * 8 / RATE + 16;
        let (tokens, text) = self.decode(sound, prompt, window, most)?;
        if window == WINDOW || (tokens.len() + 1 < most && !loops(&tokens)) {
            return text;
        }
        let (tokens, text) = self.decode(sound, prompt, WINDOW, 0)?;
        text.filter(|_| !loops(&tokens))
    }

    fn decode(
        &mut self,
        sound: &[f32],
        prompt: &str,
        window: usize,
        most: usize,
    ) -> Option<(Vec<i32>, Option<String>)> {
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        params.set_n_threads(i32::try_from(super::threads()).ok()?);
        params.set_language(Some("sv"));
        params.set_no_context(true);
        params.set_no_timestamps(true);
        params.set_temperature_inc(0.0);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_print_special(false);
        params.set_audio_ctx(i32::try_from(window).ok()?);
        params.set_max_tokens(i32::try_from(most).ok()?);
        // The library panics on a zero byte.
        if !prompt.is_empty() && !prompt.contains('\0') {
            params.set_initial_prompt(prompt);
        }
        self.state.full(params, sound).ok()?;
        let end = self.context.token_eot();
        let (mut tokens, mut bytes) = (vec![], vec![]);
        for segment in self.state.as_iter() {
            for index in 0..segment.n_tokens() {
                let token = segment.get_token(index)?.token_id();
                if token < end {
                    tokens.push(token);
                    bytes.extend_from_slice(self.context.token_to_bytes(token).ok()?);
                }
            }
        }
        let text = String::from_utf8_lossy(&bytes).trim().to_owned();
        Some((tokens, Some(text).filter(|text| !text.is_empty())))
    }
}

/// The same few tokens over and over.
fn loops(tokens: &[i32]) -> bool {
    (1..=8).any(|step| {
        let mut run = 0;
        tokens.iter().skip(step).zip(tokens).any(|(next, token)| {
            run = if next == token { run + 1 } else { 0 };
            run >= 8
        })
    })
}

#[cfg(test)]
mod tests {
    use super::loops;

    #[test]
    fn tells_a_loop_from_a_repeated_word() {
        assert!(loops(&[7, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]));
        assert!(loops(&[5; 9]));
        assert!(!loops(&[1, 2, 3, 1, 2, 3, 4, 5, 6, 7, 8]));
        assert!(!loops(&[]));
    }
}
