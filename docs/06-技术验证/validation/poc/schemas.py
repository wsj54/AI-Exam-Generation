"""试卷 JSON 结构校验器（TV-001 成功标准① 的可判定实现）。"""
from difflib import SequenceMatcher

QUESTION_TYPES = {"single_choice", "fill_in_blank", "short_answer", "essay"}
SUBJECTIVE_TYPES = {"short_answer", "essay"}


def validate_paper(paper):
    """返回问题列表（空列表 = 通过）。检查字段完整性、分值加和、类型字段匹配、主观题评分标准。"""
    issues = []
    if not isinstance(paper, dict):
        return ["顶层不是 JSON 对象"]
    meta = paper.get("meta")
    if not isinstance(meta, dict):
        return ["缺少 meta 对象"]
    for k in ("stage", "subject", "total_score", "duration_minutes", "difficulty"):
        if meta.get(k) in (None, ""):
            issues.append(f"meta.{k} 缺失")
    sections = paper.get("sections")
    if not isinstance(sections, list) or not sections:
        return issues + ["sections 为空或缺失"]
    total = 0
    ids = []
    for si, sec in enumerate(sections):
        if not sec.get("title"):
            issues.append(f"sections[{si}].title 缺失")
        questions = sec.get("questions")
        if not isinstance(questions, list) or not questions:
            issues.append(f"sections[{si}].questions 为空或缺失")
            continue
        for qi, q in enumerate(questions):
            tag = f"sections[{si}].questions[{qi}]"
            qtype = q.get("type")
            ids.append(q.get("id"))
            if qtype not in QUESTION_TYPES:
                issues.append(f"{tag}.type 非法: {qtype}")
                continue
            score = q.get("score")
            if not isinstance(score, (int, float)) or score <= 0:
                issues.append(f"{tag}.score 缺失或非法: {score}")
            else:
                total += score
            if not q.get("stem"):
                issues.append(f"{tag}.stem 缺失")
            if qtype == "single_choice":
                opts = q.get("options")
                if not isinstance(opts, list) or len(opts) < 2:
                    issues.append(f"{tag}.options 缺失或少于 2 项")
                if not q.get("answer"):
                    issues.append(f"{tag}.answer 缺失")
            elif qtype == "fill_in_blank":
                n = q.get("blanks")
                if not isinstance(n, int) or n < 1:
                    issues.append(f"{tag}.blanks 缺失或非法")
                answers = q.get("answers")
                if not isinstance(answers, list) or len(answers) != n:
                    issues.append(f"{tag}.answers 数量与 blanks 不符")
            else:  # 主观题
                if not q.get("answer"):
                    issues.append(f"{tag}.answer（标准答案）缺失")
                if not q.get("grading_criteria"):
                    issues.append(f"{tag}.grading_criteria（评分标准）缺失")
    # 分值加和
    declared = meta.get("total_score")
    if isinstance(declared, (int, float)) and total != declared:
        issues.append(f"题目分值合计 {total} != meta.total_score {declared}")
    # id 唯一
    if len(ids) != len(set(ids)):
        issues.append("存在重复题目 id")
    return issues


def find_near_duplicates(paper, threshold=0.85):
    """辅助性重复题检测：题干相似度超阈值视为疑似重复（自动化辅助，最终以人工审阅为准）。"""
    stems = []
    for sec in paper.get("sections", []):
        for q in sec.get("questions", []):
            stems.append((q.get("id"), (q.get("stem") or "")[:400]))
    dup_pairs = []
    for i in range(len(stems)):
        for j in range(i + 1, len(stems)):
            ratio = SequenceMatcher(None, stems[i][1], stems[j][1]).ratio()
            if ratio >= threshold:
                dup_pairs.append({"a": stems[i][0], "b": stems[j][0], "similarity": round(ratio, 3)})
    return dup_pairs
