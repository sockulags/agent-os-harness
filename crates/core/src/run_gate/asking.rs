use super::hub::CardRequest;
use harness_contracts::{QuestionSet, SetQuestion};
use serde_json::Value;

/// More at once is a form, and the first answers are forgotten before the last is given.
const MOST: usize = 4;

impl CardRequest {
    /// What `ask_user` puts on a card. `from` names the worker that asks.
    pub(crate) fn asked(arguments: &Value, from: Option<&str>) -> Result<Self, String> {
        let single = read(arguments);
        let many = arguments["questions"].as_array().map_or(&[][..], |a| a);
        if many.is_empty() {
            let SetQuestion {
                question,
                options,
                recommended,
            } = single.ok_or("Give a question, or several in questions.")?;
            return Ok(Self {
                question: from.map_or(question.clone(), |from| format!("{from} asks: {question}")),
                options,
                recommended,
                ..Self::default()
            });
        }
        if single.is_some() {
            return Err("Use question or questions, not both.".into());
        }
        if many.len() > MOST {
            return Err(format!(
                "Ask at most {MOST} questions at once. Keep those that block the work."
            ));
        }
        let questions = many
            .iter()
            .map(read)
            .collect::<Option<Vec<_>>>()
            .ok_or("Every entry in questions needs a question.")?;
        if let [_] = questions[..] {
            return Self::asked(&many[0], from);
        }
        let sum = format!(
            "{} questions, first: {}",
            questions.len(),
            questions[0].question
        );
        Ok(Self {
            question: from.map_or(sum.clone(), |from| format!("{from} asks {sum}")),
            set: Some(QuestionSet {
                from: from.map(str::to_owned),
                questions,
            }),
            ..Self::default()
        })
    }
}

fn read(value: &Value) -> Option<SetQuestion> {
    let question = value["question"].as_str()?.trim();
    let options: Vec<String> = value["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect();
    // Only one of the options can be recommended.
    let recommended = value["recommended"]
        .as_str()
        .filter(|choice| options.iter().any(|option| option == choice))
        .map(str::to_owned);
    (!question.is_empty()).then(|| SetQuestion {
        question: question.to_owned(),
        options,
        recommended,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn several_questions_share_a_card_that_names_who_asks() {
        let card = CardRequest::asked(
            &json!({"questions": [
                {"question": "Which form?", "options": ["Address", "Contact"], "recommended": "Address"},
                {"question": "How many?", "recommended": "Ten"},
            ]}),
            Some("The reviewer (w2)"),
        )
        .unwrap();
        assert_eq!(
            card.question,
            "The reviewer (w2) asks 2 questions, first: Which form?"
        );
        assert!(card.options.is_empty());
        let set = card.set.unwrap();
        assert_eq!(set.from.as_deref(), Some("The reviewer (w2)"));
        assert_eq!(set.questions[0].recommended.as_deref(), Some("Address"));
        assert_eq!(set.questions[1].recommended, None);
    }

    #[test]
    fn one_question_in_the_list_is_an_ordinary_card() {
        let one = json!({"question": "Which form?", "options": ["Address"]});
        assert_eq!(
            CardRequest::asked(&json!({"questions": [one]}), None),
            CardRequest::asked(&one, None)
        );
    }

    #[test]
    fn what_cannot_be_shown_is_refused() {
        let question = json!({"question": "Which?"});
        for arguments in [
            json!({}),
            json!({"question": " "}),
            json!({"questions": [question, {"options": ["a"]}]}),
            json!({"question": "Which?", "questions": [question]}),
            json!({"questions": vec![question.clone(); MOST + 1]}),
        ] {
            assert!(CardRequest::asked(&arguments, None).is_err(), "{arguments}");
        }
    }
}
