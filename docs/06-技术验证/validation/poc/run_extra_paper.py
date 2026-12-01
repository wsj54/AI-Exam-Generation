"""TV-001 补充验证：150 分大卷（不含多选题，符合 v1 题型范围），检验大卷结构稳定性与截断风险。"""
import json
import time
from pathlib import Path

import poc_client as client
import prompts
import schemas

RESULTS = Path(__file__).parent / "results"

SPEC = {"name": "paper_2b", "stage": "高一", "subject": "数学", "total_score": 150,
        "duration_minutes": 120, "difficulty": "中等偏难",
        "question_structure": "单选题 8 题×5 分，填空题 4 题×5 分，解答题 3 题（20+25+30 分）"}


def main():
    cfg = client.load_config()
    rf = {"type": "json_object"}
    report = {"spec": SPEC, "framework_attempts": None, "paper_attempts": None}

    fw_prompt = prompts.FRAMEWORK_PROMPT.format(
        stage=SPEC["stage"], subject=SPEC["subject"], total_score=SPEC["total_score"],
        duration_minutes=SPEC["duration_minutes"], difficulty=SPEC["difficulty"],
        question_structure=SPEC["question_structure"])
    fw = None
    for attempt in (1, 2):
        content, err = client.chat(cfg, [{"role": "user", "content": fw_prompt}],
                                   temperature=0.7, response_format=rf,
                                   label=f"extra_framework_a{attempt}")
        if content:
            try:
                fw = client.extract_json(content)
                report["framework_attempts"] = attempt
                break
            except Exception as e:
                print(f"框架第 {attempt} 次解析失败: {e}")
        else:
            print(f"框架第 {attempt} 次调用失败: {err}")
    if not fw:
        report["status"] = "framework_failed"
        (RESULTS / "tv001_extra_150.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        client.dump_timings()
        return

    paper_prompt = prompts.PAPER_PROMPT.format(
        stage=SPEC["stage"], subject=SPEC["subject"], total_score=SPEC["total_score"],
        duration_minutes=SPEC["duration_minutes"], difficulty=SPEC["difficulty"],
        framework_json=json.dumps(fw, ensure_ascii=False),
        schema=prompts.PAPER_SCHEMA_DESC)

    # 大卷提高输出上限到 32000，检验是否仍会截断
    for attempt in (1, 2):
        content, err = client.chat(cfg, [{"role": "user", "content": paper_prompt}],
                                   temperature=0.7, response_format=rf,
                                   label=f"extra_paper_a{attempt}", max_tokens=32000)
        report["paper_attempts"] = attempt
        if not content:
            report[f"attempt_{attempt}_error"] = err
            print(f"试卷第 {attempt} 次调用失败: {err}")
            continue
        try:
            paper = client.extract_json(content)
        except Exception as e:
            report[f"attempt_{attempt}_error"] = f"json_parse: {e}"
            print(f"试卷第 {attempt} 次解析失败（可能截断）: {e}")
            continue
        issues = schemas.validate_paper(paper)
        report["structure_issues"] = issues
        report["near_duplicates"] = schemas.find_near_duplicates(paper)
        report["status"] = "ok" if not issues else "failed"
        (RESULTS / "paper_2b.json").write_text(
            json.dumps(paper, ensure_ascii=False, indent=2), encoding="utf-8")
        break

    (RESULTS / "tv001_extra_150.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"补测完成：status={report.get('status')}，结构问题 {len(report.get('structure_issues', []))} 个")
    client.dump_timings()


if __name__ == "__main__":
    main()
