//! 提示词集中管理（ARCH 8.3）：模板按用途分文件，业务逻辑只填充变量。
//! 提示词修改视为代码变更，须提交并回归对应测试。

use crate::ai::client::CompletionRequest;

const FRAMEWORK_TEMPLATE: &str = include_str!("framework.txt");
const PAPER_SECTION_TEMPLATE: &str = include_str!("paper_section.txt");
const VERIFY_TEMPLATE: &str = include_str!("verify.txt");
const GRADE_TEMPLATE: &str = include_str!("grade.txt");

fn fill(template: &str, replacements: &[(&str, &str)]) -> String {
    let mut result = template.to_string();
    for (token, value) in replacements {
        result = result.replace(token, value);
    }
    result
}

pub fn framework_request(params_desc: &str) -> CompletionRequest {
    CompletionRequest::json(
        "你只输出符合要求的 JSON 对象，不输出解释文字。",
        fill(FRAMEWORK_TEMPLATE, &[("{{PARAMS}}", params_desc)]),
    )
}

pub fn section_request(
    params_desc: &str,
    framework_json: &str,
    section_json: &str,
) -> CompletionRequest {
    CompletionRequest::json(
        "你只输出符合要求的 JSON 对象，不输出解释文字。",
        fill(
            PAPER_SECTION_TEMPLATE,
            &[
                ("{{PARAMS}}", params_desc),
                ("{{FRAMEWORK}}", framework_json),
                ("{{SECTION}}", section_json),
            ],
        ),
    )
}

pub fn verify_request(params_desc: &str, paper_json: &str) -> CompletionRequest {
    CompletionRequest::json(
        "你只输出符合要求的 JSON 对象，不输出解释文字。",
        fill(
            VERIFY_TEMPLATE,
            &[("{{PARAMS}}", params_desc), ("{{PAPER}}", paper_json)],
        ),
    )
}

/// 修订请求：在章节生成模板后追加核验问题清单，只重生成受影响章节（BR-003）。
pub fn revise_section_request(
    params_desc: &str,
    framework_json: &str,
    section_json: &str,
    issues_json: &str,
) -> CompletionRequest {
    let mut request = section_request(params_desc, framework_json, section_json);
    request.user.push_str(&format!(
        "\n\n修订要求：请修复以下核验发现的问题后重新生成本章节，保持题型、题量与每题分值不变：\n{issues_json}"
    ));
    request
}

pub fn grade_request(
    max_score: f64,
    stem: &str,
    standard_answer: &str,
    criteria: &str,
    student_answer: &str,
) -> CompletionRequest {
    CompletionRequest::json(
        "你只输出符合要求的 JSON 对象，不输出解释文字。",
        fill(
            GRADE_TEMPLATE,
            &[
                ("{{MAX_SCORE}}", &max_score.to_string()),
                ("{{STEM}}", stem),
                ("{{ANSWER}}", standard_answer),
                ("{{CRITERIA}}", criteria),
                ("{{STUDENT_ANSWER}}", student_answer),
            ],
        ),
    )
}
