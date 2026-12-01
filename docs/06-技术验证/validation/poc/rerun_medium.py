"""TV-003 中等作答补测：max_tokens 提高到 16000 以容纳推理型模型的思考预算。"""
import json
import time
import urllib.request
from pathlib import Path

import poc_client as client
import prompts

RESULTS = Path(__file__).parent / "results"


def raw_chat(cfg, messages, temperature, max_tokens, label):
    url = cfg["base_url"].rstrip("/") + "/chat/completions"
    payload = {"model": cfg["model"], "messages": messages,
               "temperature": temperature, "max_tokens": max_tokens}
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json",
                 "Authorization": f"Bearer {cfg['api_key']}"}, method="POST")
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=600) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    msg = data["choices"][0]["message"]
    return {
        "finish_reason": data["choices"][0].get("finish_reason"),
        "content": msg.get("content") or "",
        "reasoning_tokens": (data.get("usage", {}).get("completion_tokens_details") or {})
        .get("reasoning_tokens"),
        "elapsed": round(time.time() - t0, 1),
    }


def main():
    cfg = client.load_config()
    paper = json.loads((RESULTS / "paper_3.json").read_text(encoding="utf-8"))
    subjects = [q for sec in paper["sections"] for q in sec["questions"]
                if q["type"] in ("short_answer", "essay")]
    picked = [subjects[0], subjects[-1]]
    report = {"questions": []}

    for q in picked:
        qd = {"id": q["id"], "score": q["score"], "type": q["type"], "answers": []}
        # 生成中等作答
        gen_prompt = (f"以下是题目：{q['stem']}\n请以一名中等水平学生的身份作答："
                      f"答出部分要点、存在遗漏和小错误，篇幅 150 字左右。只输出作答内容。")
        g = raw_chat(cfg, [{"role": "user", "content": gen_prompt}], 0.7, 4000,
                     f"rerun_gen_Q{q['id']}")
        medium = g["content"].strip()
        qd["gen_meta"] = {"finish_reason": g["finish_reason"],
                          "reasoning_tokens": g["reasoning_tokens"],
                          "medium_answer": medium}
        print(f"Q{q['id']} 中等作答：finish={g['finish_reason']}，"
              f"reasoning_tokens={g['reasoning_tokens']}，长度={len(medium)}")

        # 判分 3 次：max_tokens 16000
        scores, transcripts = [], []
        for run_no in (1, 2, 3):
            gp = prompts.GRADE_PROMPT.format(score=q["score"], stem=q["stem"],
                                             answer=q["answer"],
                                             grading_criteria=q["grading_criteria"],
                                             student_answer=medium)
            r = raw_chat(cfg, [{"role": "user", "content": gp}], 0.0, 16000,
                         f"rerun_grade_Q{q['id']}_r{run_no}")
            entry = {"run": run_no, "finish_reason": r["finish_reason"],
                     "reasoning_tokens": r["reasoning_tokens"], "elapsed": r["elapsed"]}
            if r["content"]:
                try:
                    parsed = client.extract_json(r["content"])
                    entry["score"] = parsed.get("score")
                    entry["reasoning"] = parsed.get("reasoning")
                    scores.append(parsed.get("score"))
                except Exception as e:
                    entry["error"] = f"json_parse: {e}"
            else:
                entry["error"] = f"空 content（finish={r['finish_reason']}）"
            transcripts.append(entry)
        valid = [s for s in scores if isinstance(s, (int, float))]
        rng = (max(valid) - min(valid)) if len(valid) == 3 else None
        qd["answers"].append({
            "kind": "medium", "scores": scores, "range": rng,
            "tolerance": round(q["score"] * 0.1, 2),
            "within_tolerance": rng is not None and rng <= q["score"] * 0.1,
            "transcripts": transcripts})
        print(f"Q{q['id']}（{q['score']}分/medium）：3 次判分 {scores}，极差 {rng}，"
              f"容差 {round(q['score'] * 0.1, 2)}")
        report["questions"].append(qd)

    (RESULTS / "tv003_medium_rerun.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("补测完成：results/tv003_medium_rerun.json")
    client.dump_timings()


if __name__ == "__main__":
    main()
