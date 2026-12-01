"""OpenAI 兼容 API 客户端：零第三方依赖，逐次计时，response_format 探测。"""
import json
import time
import urllib.request
import urllib.error
from pathlib import Path

CONFIG_PATH = Path(__file__).parent / "config.local.json"
RESULTS_DIR = Path(__file__).parent / "results"

_TIMINGS = []  # 每次调用的计时记录（TV-004）


def load_config():
    if not CONFIG_PATH.exists():
        raise FileNotFoundError(
            f"缺少配置文件 {CONFIG_PATH}。请复制 config.local.json.example 为 config.local.json 并填入 base_url / api_key / model。"
        )
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    for k in ("base_url", "api_key", "model"):
        if not cfg.get(k) or "你的" in str(cfg.get(k)):
            raise ValueError(f"config.local.json 中 {k} 未填写真实值。")
    return cfg


def chat(cfg, messages, temperature=0.7, response_format=None, max_tokens=8192,
         label="unlabeled", retries=2):
    """调用 /chat/completions。返回 (content_str, error_dict_or_None)。计时计入 _TIMINGS。"""
    url = cfg["base_url"].rstrip("/") + "/chat/completions"
    payload = {
        "model": cfg["model"],
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if response_format:
        payload["response_format"] = response_format
    last_err = None
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {cfg['api_key']}",
            },
            method="POST",
        )
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            elapsed = round(time.time() - t0, 2)
            content = data["choices"][0]["message"]["content"]
            usage = data.get("usage", {})
            _TIMINGS.append({
                "label": label, "attempt": attempt, "elapsed_sec": elapsed,
                "ok": True, "prompt_tokens": usage.get("prompt_tokens"),
                "completion_tokens": usage.get("completion_tokens"),
            })
            return content, None
        except urllib.error.HTTPError as e:
            elapsed = round(time.time() - t0, 2)
            body = e.read().decode("utf-8", errors="replace")[:2000]
            last_err = {"type": "http_error", "status": e.code, "body": body}
            _TIMINGS.append({"label": label, "attempt": attempt,
                             "elapsed_sec": elapsed, "ok": False, "error": body[:200]})
        except Exception as e:  # 网络错误、超时、解析错误
            elapsed = round(time.time() - t0, 2)
            last_err = {"type": type(e).__name__, "message": str(e)}
            _TIMINGS.append({"label": label, "attempt": attempt,
                             "elapsed_sec": elapsed, "ok": False, "error": str(e)[:200]})
        time.sleep(2)  # 重试前短暂等待
    return None, last_err


def extract_json(text):
    """从模型回复中提取 JSON（容忍 ```json 包裹与前后缀文本）。"""
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
    start = text.find("{")
    if start == -1:
        raise ValueError("回复中未找到 JSON 对象")
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return json.loads(text[start:i + 1])
    raise ValueError("JSON 未闭合")


def probe_response_format(cfg):
    """探测端点对 response_format 两种模式的支持情况（TV-001 前置探测）。"""
    probe_msgs = [{"role": "user", "content": '返回一个 JSON 对象：{"ok": true}'}]
    result = {}
    # 模式 1：json_object
    content, err = chat(cfg, probe_msgs, temperature=0,
                        response_format={"type": "json_object"},
                        label="probe_json_object", retries=1, max_tokens=100)
    ok = False
    if content:
        try:
            ok = extract_json(content).get("ok") is True
        except Exception:
            ok = False
    result["json_object"] = {"supported": ok, "error": err}
    # 模式 2：json_schema + strict
    schema = {
        "type": "json_schema",
        "json_schema": {
            "name": "probe",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {"ok": {"type": "boolean"}},
                "required": ["ok"],
                "additionalProperties": False,
            },
        },
    }
    content, err = chat(cfg, probe_msgs, temperature=0,
                        response_format=schema,
                        label="probe_json_schema", retries=1, max_tokens=100)
    ok = False
    if content:
        try:
            ok = extract_json(content).get("ok") is True
        except Exception:
            ok = False
    result["json_schema_strict"] = {"supported": ok, "error": err}
    return result


def dump_timings():
    RESULTS_DIR.mkdir(exist_ok=True)
    if not _TIMINGS:  # 空进程不覆盖既有计时证据（补测脚本可能不产生计时记录）
        return {"calls_total": 0, "calls_failed": 0, "total_elapsed_sec": 0, "by_label": {}, "skipped_write": True}
    total_ok = [t for t in _TIMINGS if t["ok"]]
    summary = {
        "calls_total": len(_TIMINGS),
        "calls_failed": len(_TIMINGS) - len(total_ok),
        "total_elapsed_sec": round(sum(t["elapsed_sec"] for t in total_ok), 1),
        "by_label": {},
    }
    for t in _TIMINGS:
        by = summary["by_label"].setdefault(t["label"], {"count": 0, "failed": 0, "elapsed_sec": 0})
        by["count"] += 1
        by["failed"] += 0 if t["ok"] else 1
        by["elapsed_sec"] = round(by["elapsed_sec"] + t["elapsed_sec"], 2)
    (RESULTS_DIR / "timings.json").write_text(
        json.dumps({"summary": summary, "raw": _TIMINGS}, ensure_ascii=False, indent=2),
        encoding="utf-8")
    return summary
