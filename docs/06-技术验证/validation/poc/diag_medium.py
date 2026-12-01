"""TV-003 中等作答判分诊断：保留原始响应全貌（finish_reason / message 键 / content 长度），定位空内容原因。"""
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
        "label": label, "elapsed": round(time.time() - t0, 1),
        "finish_reason": data["choices"][0].get("finish_reason"),
        "message_keys": list(msg.keys()),
        "content_len": len(msg.get("content") or ""),
        "content_head": (msg.get("content") or "")[:500],
        "reasoning_len": len(msg.get("reasoning_content") or ""),
        "usage": data.get("usage"),
    }


def main():
    cfg = client.load_config()
    paper = json.loads((RESULTS / "paper_3.json").read_text(encoding="utf-8"))
    subjects = [q for sec in paper["sections"] for q in sec["questions"]
                if q["type"] in ("short_answer", "essay")]
    picked = [subjects[0], subjects[-1]]
    diag = {"questions": []}

    for q in picked:
        qd = {"id": q["id"], "score": q["score"], "medium_answers": []}
        # 步骤 1：生成中等作答（原始响应记录）
        gen_prompt = (f"以下是题目：{q['stem']}\n请以一名中等水平学生的身份作答："
                      f"答出部分要点、存在遗漏和小错误，篇幅 150 字左右。只输出作答内容。")
        g_info = raw_chat(cfg, [{"role": "user", "content": gen_prompt}],
                          0.7, 1000, f"diag_gen_Q{q['id']}")
        medium = ""
        if g_info["content_head"]:
            medium = g_info["content_head"] if g_info["content_len"] <= 500 else None
        # content 可能超过 500 字头，重新取完整 content：直接再解析一次太浪费，改用完整调用
        content, err = client.chat(cfg, [{"role": "user", "content": gen_prompt}],
                                   temperature=0.7, label=f"diag_gen_full_Q{q['id']}", max_tokens=1000)
        medium = content.strip() if content else None
        qd["gen_raw"] = g_info
        qd["medium_answer_preview"] = (medium or "")[:200]

        # 步骤 2：用中等作答判分 3 次（原始响应记录）
        runs = []
        if medium:
            for run_no in (1, 2, 3):
                gp = prompts.GRADE_PROMPT.format(score=q["score"], stem=q["stem"],
                                                 answer=q["answer"],
                                                 grading_criteria=q["grading_criteria"],
                                                 student_answer=medium)
                info = raw_chat(cfg, [{"role": "user", "content": gp}],
                                0.0, 2000, f"diag_grade_Q{q['id']}_r{run_no}")
                scores = None
                if info["content_head"]:
                    try:
                        scores = client.extract_json(
                            info["content_head"] if info["content_len"] <= 500 else "")
                    except Exception:
                        scores = "parse_fail(内容超预览长度，见 content_len)"
                info["parsed_score"] = scores
                runs.append(info)
        qd["grade_runs"] = runs
        diag["questions"].append(qd)
        print(f"Q{q['id']} 完成：gen content_len={g_info['content_len']}, "
              f"finish={g_info['finish_reason']}, keys={g_info['message_keys']}")

    (RESULTS / "diag_medium.json").write_text(
        json.dumps(diag, ensure_ascii=False, indent=2), encoding="utf-8")
    print("诊断完成：results/diag_medium.json")
    client.dump_timings()


if __name__ == "__main__":
    main()
