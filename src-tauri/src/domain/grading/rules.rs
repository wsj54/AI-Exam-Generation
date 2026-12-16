//! 客观题规则引擎（BR-004）：全对才得分；填空题可选按空均分。

use serde_json::Value;

use crate::domain::generation::paper::{AnswerValue, Question, QuestionType};

#[derive(Debug, Clone, PartialEq)]
pub struct ObjectiveResult {
    pub score: f64,
    pub reasoning: String,
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// 判分客观题；主观题返回 `None`（交由 AI 判分）。
pub fn grade_objective(question: &Question, student_answer: &Value) -> Option<ObjectiveResult> {
    match question.question_type {
        QuestionType::SingleChoice => {
            let expected = match &question.answer {
                AnswerValue::Single(answer) => answer.trim().to_string(),
                AnswerValue::Multiple(list) => list.first().cloned().unwrap_or_default(),
            };
            let actual = student_answer
                .as_str()
                .map(str::trim)
                .unwrap_or_default()
                .to_string();
            let correct = !expected.is_empty() && actual.eq_ignore_ascii_case(&expected);
            Some(ObjectiveResult {
                score: if correct { question.score } else { 0.0 },
                reasoning: if correct {
                    "答案正确".to_string()
                } else if actual.is_empty() {
                    "未作答".to_string()
                } else {
                    format!("答案错误，正确答案：{expected}")
                },
            })
        }
        QuestionType::FillInBlank => {
            let expected: Vec<String> = match &question.answer {
                AnswerValue::Multiple(list) => list.iter().map(|s| s.trim().to_string()).collect(),
                AnswerValue::Single(answer) => vec![answer.trim().to_string()],
            };
            let actual: Vec<String> = student_answer
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .map(|item| item.as_str().unwrap_or_default().trim().to_string())
                        .collect()
                })
                .unwrap_or_default();

            let total = expected.len();
            if total == 0 {
                return Some(ObjectiveResult {
                    score: 0.0,
                    reasoning: "题目缺少标准答案".to_string(),
                });
            }

            let correct_count = expected
                .iter()
                .enumerate()
                .filter(|(index, expected_item)| {
                    actual
                        .get(*index)
                        .map(|actual_item| actual_item == *expected_item)
                        .unwrap_or(false)
                })
                .count();

            let per_blank = question.strategy.as_deref() == Some("per_blank");
            let score = if per_blank {
                round2(question.score * correct_count as f64 / total as f64)
            } else if correct_count == total {
                question.score
            } else {
                0.0
            };

            Some(ObjectiveResult {
                score,
                reasoning: format!("答对 {correct_count}/{total} 空"),
            })
        }
        QuestionType::ShortAnswer | QuestionType::Essay => None,
    }
}

/// 标准答案的可读文本（用于展示与判分提示）。
pub fn answer_text(answer: &AnswerValue) -> String {
    match answer {
        AnswerValue::Single(value) => value.clone(),
        AnswerValue::Multiple(list) => list.join("；"),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::domain::generation::paper::{Question, QuestionType};

    fn single() -> Question {
        Question {
            id: "q1".into(),
            question_type: QuestionType::SingleChoice,
            score: 3.0,
            stem: "题干".into(),
            options: Some(vec!["A. 甲".into(), "B. 乙".into()]),
            answer: AnswerValue::Single("A".into()),
            criteria: None,
            strategy: None,
            media: None,
        }
    }

    fn blank(strategy: Option<&str>) -> Question {
        Question {
            id: "q2".into(),
            question_type: QuestionType::FillInBlank,
            score: 4.0,
            stem: "____ 与 ____".into(),
            options: None,
            answer: AnswerValue::Multiple(vec!["3e8".into(), "340".into()]),
            criteria: None,
            strategy: strategy.map(str::to_string),
            media: None,
        }
    }

    #[test]
    fn single_choice_all_or_nothing() {
        let question = single();
        assert_eq!(grade_objective(&question, &json!("A")).unwrap().score, 3.0);
        assert_eq!(grade_objective(&question, &json!("a")).unwrap().score, 3.0);
        assert_eq!(grade_objective(&question, &json!("B")).unwrap().score, 0.0);
        assert_eq!(grade_objective(&question, &json!("")).unwrap().score, 0.0);
    }

    #[test]
    fn fill_in_blank_default_all_or_nothing() {
        let question = blank(None);
        assert_eq!(
            grade_objective(&question, &json!(["3e8", "340"])).unwrap().score,
            4.0
        );
        assert_eq!(
            grade_objective(&question, &json!(["3e8", "0"])).unwrap().score,
            0.0
        );
    }

    #[test]
    fn fill_in_blank_per_blank_averages_score() {
        let question = blank(Some("per_blank"));
        let result = grade_objective(&question, &json!(["3e8", "0"])).unwrap();
        assert_eq!(result.score, 2.0);
        assert!(result.reasoning.contains("1/2"));
    }

    #[test]
    fn subjective_returns_none() {
        let question = Question {
            id: "q3".into(),
            question_type: QuestionType::ShortAnswer,
            score: 6.0,
            stem: "简答".into(),
            options: None,
            answer: AnswerValue::Single("参考答案".into()),
            criteria: Some("评分标准".into()),
            strategy: None,
            media: None,
        };
        assert!(grade_objective(&question, &json!("作答")).is_none());
    }

    #[test]
    fn answer_text_joins_multiple() {
        assert_eq!(
            answer_text(&AnswerValue::Multiple(vec!["a".into(), "b".into()])),
            "a；b"
        );
        assert_eq!(answer_text(&AnswerValue::Single("A".into())), "A");
    }
}
