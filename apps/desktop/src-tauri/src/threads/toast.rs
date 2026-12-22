pub(super) fn action(index: usize) -> String {
    format!("answer-{index}")
}

pub(super) fn answer(
    card: Option<&(String, Vec<String>)>,
    action: Option<&str>,
) -> Option<(String, String)> {
    let (id, options) = card?;
    let index = action?.strip_prefix("answer-")?.parse::<usize>().ok()?;
    Some((id.clone(), options.get(index)?.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toast_answers_use_only_the_choices_on_the_original_card() {
        let card = (
            "approval".to_owned(),
            vec!["Allow".to_owned(), "Refuse".to_owned()],
        );
        for (index, option) in card.1.iter().enumerate() {
            let argument = action(index);
            assert!(!argument.chars().any(char::is_control));
            assert_eq!(
                answer(Some(&card), Some(&argument)),
                Some((card.0.clone(), option.clone()))
            );
        }
        for invalid in [
            None,
            Some(""),
            Some("Allow"),
            Some("review"),
            Some("answer-2"),
            Some("answer-x"),
        ] {
            assert_eq!(answer(Some(&card), invalid), None);
        }
        assert_eq!(answer(None, Some(&action(0))), None);
    }
}
