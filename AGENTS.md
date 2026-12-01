# 项目规则

## 版本管理

- 根目录 `VERSION` 是本项目唯一的版本号来源，格式为语义化版本 `MAJOR.MINOR.PATCH`，当前基线为 `0.1.0`。
- 不要在其他文件里写死版本号字符串（README、文档、代码都算），需要展示时从 `VERSION` 读取。
- 发布标签统一为 `v<版本号>` 的 annotated tag，必须与 `VERSION` 一致。
- 版本号回退属于错误状态：低于最近发布标签时钩子会直接拒绝推送。

## 推送流程

克隆仓库后需要执行一次以下命令，启用仓库内的钩子：

```powershell
git config core.hooksPath .githooks
```

推送 `main` 到 `origin` 时，`.githooks/pre-push` 会：

1. 读取 `VERSION` 与最近的 `v*` 标签；
2. 版本已发布但存在待发布变更时，询问递增类型（`patch` / `minor` / `major`，默认 `patch`），写回 `VERSION`、创建版本提交并打新标签；
3. 只要钩子改动了任何内容，就中止本次推送，提示重新执行。

所以推送统一用：

```powershell
git push --follow-tags
```

只用 `git push` 时标签会留在本地，版本状态与远端不一致。

## 可绕过的情形

- 推送到其他分支、推送标签：不触发版本校验。
- 应急可用 `git push --no-verify` 跳过钩子，但下次正常推送前必须补上版本号，否则版本历史会断档。

## 已记录的决策

- [ADR 0001：推送前拦截并要求版本递增](docs/adr/0001-version-bump-on-push.md)
- 术语见 [GLOSSARY.md](GLOSSARY.md)
