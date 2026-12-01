"""PoC 主编排：TV-001 生成 → TV-002 注入错误核验 → TV-003 重复判分 → TV-004 耗时汇总。

用法：python run_poc.py
产物均在 results/ 目录，失败也会保留已完成部分与日志。
"""
import json
import sys
import time
from pathlib import Path

import poc_client as client
import prompts
import schemas

RESULTS = Path(__file__).parent / "results"
LOG = RESULTS / "run.log"


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def save(name, data):
    RESULTS.mkdir(exist_ok=True)
    p = RESULTS / name
    if isinstance(data, (dict, list)):
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    else:
        p.write_text(str(data), encoding="utf-8")
    log(f"已保存 {p.name}")


# ---------------- 出卷参数（TV-001 测试输入） ----------------
PAPER_SPECS = [
    {"name": "paper_1", "stage": "高一", "subject": "数学", "total_score": 100,
     "duration_minutes": 90, "difficulty": "中等",
     "question_structure": "单选题 8 题×5 分，填空题 3 题×5 分，解答题 3 题（12+12+9 分）"},
    {"name": "paper_2", "stage": "高一", "subject": "数学", "total_score": 150,
     "duration_minutes": 120, "difficulty": "中等偏难",
     "question_structure": "单选题 8 题×5 分，多选题 3 题×6 分，填空题 3 题×5 分，解答题 3 题（14+15+17 分）"},
    {"name": "paper_3", "stage": "高中", "subject": "历史", "total_score": 100,
     "duration_minutes": 90, "difficulty": "中等",
     "question_structure": "单选题 10 题×4 分，简答题 2 题×10 分，材料分析题 1 题×16 分，论述题 1 题×20 分"},
]

# TV-002 注入用超纲题（高一数学范围外：大学高数内容）
INJECTED_OOS = {
    "id": "INJECT_OOS", "type": "short_answer", "score": 6,
    "stem": "利用洛必达法则求极限：lim(x→0) (e^x - 1 - x) / x²。",
    "answer": "分子分母分别求导两次，极限为 1/2。",
    "grading_criteria": "正确使用洛必达法则求导一次得 3 分，求出最终值 1/2 得 3 分。",
}


def gen_framework(cfg, spec, rf):
    """生成框架 JSON，失败自动重试 1 次（BR-019 口径）。"""
    prompt = prompts.FRAMEWORK_PROMPT.format(
        stage=spec["stage"], subject=spec["subject"], total_score=spec["total_score"],
        duration_minutes=spec["duration_minutes"], difficulty=spec["difficulty"],
        question_structure=spec["question_structure"])
    for attempt in (1, 2):
        content, err = client.chat(cfg, [{"role": "user", "content": prompt}],
                                   temperature=cfg.get("temperature_generation", 0.7),
                                   response_format=rf, label=f"framework_{spec['name']}_a{attempt}")
        if content:
            try:
                fw = client.extract_json(content)
                if fw.get("sections"):
                    return fw, None, attempt
                err = {"type": "empty_sections"}
            except Exception as e:
                err = {"type": "json_parse", "message": str(e)}
        log(f"{spec['name']} 框架生成第 {attempt} 次失败：{err}")
    return None, err, 2


def gen_paper(cfg, spec, framework, rf):
    """生成完整试卷 JSON，失败自动重试 1 次（BR-019 口径）。"""
    prompt = prompts.PAPER_PROMPT.format(
        stage=spec["stage"], subject=spec["subject"], total_score=spec["total_score"],
        duration_minutes=spec["duration_minutes"], difficulty=spec["difficulty"],
        framework_json=json.dumps(framework, ensure_ascii=False),
        schema=prompts.PAPER_SCHEMA_DESC)
    for attempt in (1, 2):
        content, err = client.chat(cfg, [{"role": "user", "content": prompt}],
                                   temperature=cfg.get("temperature_generation", 0.7),
                                   response_format=rf, label=f"paper_{spec['name']}_a{attempt}",
                                   max_tokens=16000)
        if content:
            try:
                paper = client.extract_json(content)
                issues = schemas.validate_paper(paper)
                return paper, issues, err, attempt
            except Exception as e:
                err = {"type": "json_parse", "message": str(e)}
        log(f"{spec['name']} 试卷生成第 {attempt} 次失败：{err}")
    return None, ["生成两次均失败"], err, 2


def run_tv001(cfg, rf):
    log("=== TV-001 开始：生成 3 份试卷 ===")
    report = {"response_format_used": rf, "papers": {}}
    for spec in PAPER_SPECS:
        fw, ferr, fa = gen_framework(cfg, spec, rf)
        if fw is None:
            report["papers"][spec["name"]] = {"status": "framework_failed", "error": ferr}
            continue
        paper, issues, perr, pa = gen_paper(cfg, spec, fw, rf)
        entry = {"framework_attempts": fa, "paper_attempts": pa,
                 "structure_issues": issues, "status": "ok" if paper and not issues else "failed"}
        if paper:
            entry["near_duplicates"] = schemas.find_near_duplicates(paper)
            save(f"{spec['name']}.json", paper)
            entry["framework"] = fw
        else:
            entry["error"] = perr
        report["papers"][spec["name"]] = entry
        log(f"{spec['name']}：{entry['status']}，结构问题 {len(issues)}，疑似重复 {len(entry.get('near_duplicates', []))}")
    save("tv001_report.json", report)
    return report


def run_tv002(cfg, spec, rf):
    log("=== TV-002 开始：注入错误与核验 ===")
    paper_path = RESULTS / "paper_1.json"
    if not paper_path.exists():
        save("tv002_report.json", {"status": "skipped", "reason": "paper_1.json 不存在"})
        return None
    paper = json.loads(paper_path.read_text(encoding="utf-8"))
    corrupted = json.loads(json.dumps(paper, ensure_ascii=False))
    injection_log = []

    # 注入①：重复题——复制第一道单选题为末尾近乎相同的新题
    q1 = None
    for sec in corrupted["sections"]:
        for q in sec["questions"]:
            if q["type"] == "single_choice":
                q1 = q
                break
        if q1:
            break
    dup = dict(q1)
    dup["id"] = "INJECT_DUP"
    dup["stem"] = q1["stem"]  # 原样复制（近重复最典型形态）
    corrupted["sections"][-1]["questions"].append(dup)
    injection_log.append({"id": "INJECT_DUP", "kind": "duplicate",
                          "detail": f"复制自 {q1['id']}，题干与选项完全相同"})

    # 注入②：超纲题
    corrupted["sections"][-1]["questions"].append(INJECTED_OOS)
    injection_log.append({"id": "INJECT_OOS", "kind": "out_of_scope",
                          "detail": "大一高数内容（洛必达法则），超出高一数学范围"})

    # 注入③：知识性错误——把第一道单选题的正确答案改为错误选项
    opts = q1["options"]
    wrong = next(o.strip()[0] for o in opts if not o.strip().startswith(q1["answer"]))
    injection_log.append({"id": q1["id"], "kind": "knowledge_error",
                          "detail": f"正确答案 {q1['answer']} 被改为 {wrong}"})
    q1["answer"] = wrong

    save("corrupted_paper.json", corrupted)
    save("injection_log.json", injection_log)

    injected_ids = {item["id"] for item in injection_log}
    rounds = []
    current = corrupted
    found_ids_total = set()
    for round_no in (1, 2, 3):  # BR-003：核验修订最多 3 轮
        vp = prompts.VERIFY_PROMPT.format(stage=spec["stage"], subject=spec["subject"],
                                          paper_json=json.dumps(current, ensure_ascii=False))
        content, err = client.chat(cfg, [{"role": "user", "content": vp}],
                                   temperature=0.2, response_format=rf,
                                   label=f"verify_r{round_no}", max_tokens=4000)
        if not content:
            rounds.append({"round": round_no, "error": err})
            break
        try:
            result = client.extract_json(content)
        except Exception as e:
            rounds.append({"round": round_no, "error": f"json_parse: {e}"})
            break
        issues = result.get("issues", [])
        found_ids = {i.get("question_id") for i in issues}
        found_ids_total |= found_ids
        rounds.append({"round": round_no, "issues": issues,
                       "found_injected": sorted(found_ids & injected_ids),
                       "missed_injected": sorted(injected_ids - found_ids_total)})
        log(f"核验第 {round_no} 轮：报告问题 {len(issues)} 个，命中注入 {sorted(found_ids & injected_ids)}")
        if found_ids & injected_ids:
            break  # 发现注入错误即达成测试目的；修订能力由后续开发迭代深化，不在本 PoC 展开
    detected = found_ids_total & injected_ids
    report = {"injected": injection_log, "rounds": rounds,
              "detected_count": len(detected), "detected": sorted(detected),
              "missed": sorted(injected_ids - detected)}
    save("tv002_report.json", report)
    return report


def run_tv003(cfg, rf):
    log("=== TV-003 开始：主观题重复判分 ===")
    paper_path = RESULTS / "paper_3.json"
    if not paper_path.exists():
        save("tv003_report.json", {"status": "skipped", "reason": "paper_3.json 不存在"})
        return None
    paper = json.loads(paper_path.read_text(encoding="utf-8"))
    subjects = []
    for sec in paper["sections"]:
        for q in sec["questions"]:
            if q["type"] in ("short_answer", "essay"):
                subjects.append(q)
    if len(subjects) < 2:
        save("tv003_report.json", {"status": "skipped", "reason": "主观题不足 2 道"})
        return None
    picked = [subjects[0], subjects[-1]]  # 一道简答 + 一道论述/压轴

    report = {"questions": []}
    for q in picked:
        # 学生作答：高质量 = 标准答案本身；中等 = 模型生成（测试输入生成步骤，已在验证记录披露）
        good_answer = q["answer"]
        gen_prompt = (f"以下是题目：{q['stem']}\n请以一名中等水平学生的身份作答："
                      f"答出部分要点、存在遗漏和小错误，篇幅 150 字左右。只输出作答内容。")
        content, err = client.chat(cfg, [{"role": "user", "content": gen_prompt}],
                                   temperature=0.7, label=f"medium_answer_Q{q['id']}", max_tokens=1000)
        medium_answer = content.strip() if content else None

        q_report = {"id": q["id"], "score": q["score"], "type": q["type"], "answers": []}
        for label, ans in (("high", good_answer), ("medium", medium_answer)):
            if not ans:
                continue
            scores = []
            transcripts = []
            for run_no in (1, 2, 3):
                gp = prompts.GRADE_PROMPT.format(score=q["score"], stem=q["stem"],
                                                 answer=q["answer"],
                                                 grading_criteria=q["grading_criteria"],
                                                 student_answer=ans)
                gc, gerr = client.chat(cfg, [{"role": "user", "content": gp}],
                                       temperature=cfg.get("temperature_grading", 0.0),
                                       response_format=rf, label=f"grade_Q{q['id']}_{label}_r{run_no}",
                                       max_tokens=2000)
                if gc:
                    try:
                        g = client.extract_json(gc)
                        scores.append(g.get("score"))
                        transcripts.append({"run": run_no, "score": g.get("score"),
                                            "reasoning": g.get("reasoning")})
                    except Exception as e:
                        transcripts.append({"run": run_no, "error": str(e)})
                else:
                    transcripts.append({"run": run_no, "error": gerr})
            valid = [s for s in scores if isinstance(s, (int, float))]
            rng = (max(valid) - min(valid)) if len(valid) == 3 else None
            q_report["answers"].append({
                "kind": label, "scores": scores, "range": rng,
                "tolerance": round(q["score"] * 0.1, 2),
                "within_tolerance": rng is not None and rng <= q["score"] * 0.1,
                "transcripts": transcripts})
            log(f"Q{q['id']}（{q['score']}分/{label}）：3 次判分 {scores}，极差 {rng}，容差 {q['score'] * 0.1}")
        report["questions"].append(q_report)
    save("tv003_report.json", report)
    return report


def main():
    t_start = time.time()
    cfg = client.load_config()
    log(f"PoC 启动：model={cfg['model']}，base_url={cfg['base_url']}")

    # 步骤 0：探测 response_format 支持
    probe = client.probe_response_format(cfg)
    save("probe_result.json", probe)
    if probe["json_schema_strict"]["supported"]:
        rf = {"type": "json_schema", "json_schema": {"name": "poc", "strict": False, "schema": {}}}
        rf = None  # 生成用大 schema 不便 strict；记录探测结果即可，生成走 json_object 或提示词
        if probe["json_object"]["supported"]:
            rf = {"type": "json_object"}
        else:
            rf = None
    elif probe["json_object"]["supported"]:
        rf = {"type": "json_object"}
    else:
        rf = None
    log(f"response_format 探测：{probe}；生成采用：{rf or '纯提示词约束'}")

    tv001 = run_tv001(cfg, rf)
    tv002 = run_tv002(cfg, PAPER_SPECS[0], rf)
    tv003 = run_tv003(cfg, rf)

    # TV-004：耗时汇总
    summary = client.dump_timings()
    log(f"=== TV-004 耗时汇总：调用 {summary['calls_total']} 次，失败 {summary['calls_failed']}，"
        f"合计 {summary['total_elapsed_sec']} 秒 ===")
    log(f"PoC 结束，总耗时 {round(time.time() - t_start, 1)} 秒")

    save("poc_final_summary.json", {
        "tv001": tv001, "tv002_detected": tv002 and tv002["detected_count"],
        "tv003": tv003 and [{"id": q["id"], "answers": [
            {"kind": a["kind"], "scores": a["scores"], "within_tolerance": a["within_tolerance"]}
            for a in q["answers"]]} for q in tv003["questions"]],
        "timings_summary": summary})


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback
        log("PoC 异常终止：\n" + traceback.format_exc())
        client.dump_timings()
        sys.exit(1)
