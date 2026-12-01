# PoC：模型链路技术验证（TV-001～TV-005）

本目录是第六阶段技术验证的 PoC 代码与证据，**不属于产品代码**（DEVELOPMENT_APPROACH CL-007）。

## 文件结构

| 文件 | 作用 |
| --- | --- |
| `config.local.json` | 本地配置：接口地址 / API Key / 模型名（已被 .gitignore 覆盖，禁止提交） |
| `config.local.json.example` | 配置模板 |
| `poc_client.py` | OpenAI 兼容 API 客户端（urllib 标准库）+ response_format 探测 + 逐次计时 |
| `schemas.py` | 试卷 JSON 结构校验器（TV-001） |
| `prompts.py` | 出卷 / 核验 / 判分 / 护栏提示词 |
| `run_poc.py` | 主编排：TV-001 生成 → TV-002 注入错误核验 → TV-003 重复判分 → TV-004 耗时汇总 |
| `run_guardrail.py` | TV-005 护栏越界测试（依赖 run_poc.py 生成的数学卷） |
| `results/` | 运行产物：试卷 JSON、探测结果、判分记录、护栏对话、耗时表、日志 |

## 运行方式

```powershell
# 1. 复制配置模板并填入真实值（config.local.json 已于 2026-12-01 清理，防密钥残留）
copy config.local.json.example config.local.json
# 编辑 config.local.json：base_url / api_key / model

# 2. 运行主 PoC（TV-001/002/003/004）
python run_poc.py

# 3. 运行护栏测试（TV-005，需先生成数学卷）
python run_guardrail.py

# 4. 补充脚本
python rerun_medium.py    # 判分中等作答补测（大 token 预算）
python run_extra_paper.py # 150 分大卷补测
```

## 输入说明

- 3 份试卷参数内置：高一数学 ×2（100分/中等、150分/中等偏难）、高中历史 ×1（主观题重）。
- TV-002 注入的 3 类错误由脚本构造并留痕（`results/injection_log.json`），便于核对漏检。
- TV-003 的学生作答样本：「高质量」作答采用试卷标准答案本身；「中等」作答由模型按"部分要点、含错误"指令生成（测试输入生成步骤，不影响判分一致性结论的有效性，已在验证记录中披露）。
