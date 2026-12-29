---
name: feature-map-v2
description: 用户提到 feature-map 或「功能导航」，或需要查找、解释、审查、修改项目功能时使用。联合检索 docs/feature-map.yaml、专题标题和章节别名，定位实现、核对需求、排查问题、反查变更影响并按需维护导航。也适用于从 V1 迁移功能导航。
---

# 功能导航

可直接检索没有 Frontmatter 的专题。用户明确要求从 V1 迁移时，先读[迁移指令](reference/migrate-from-v1.md)。

## 定位与回答

1. 从用户描述提取操作、预期结果、模块名、接口或事件名。跨模块问题分别检索触发条件和结果。
2. 在目标工作树中查询。按命中依据区分同名功能，先读命中章节、相关实现和必要的交叉引用。命中不足时补查正文，再搜索相关源码，按需扩大范围。脚本不可用时直接检索 YAML、专题和源码，说明未执行的检查。
3. 从实际入口核对调用链、状态归属与可观察结果。文件存在、索引未命中都不能单独证明功能是否可用。说明结论、关键证据和跨系统确认边界。

## 查询命令

从目标仓库根目录执行。示例使用项目级安装路径，装在其他位置时替换为本 skill 的实际脚本路径。需要 Python 3.10+、PyYAML 和 markdown-it-py。脚本只读，直接使用当前工作树，无需构建索引。

下面以文档编辑功能为例，使用时替换为目标项目的检索词和源码路径。

```sh
python -B .agents/skills/feature-map-v2/scripts/search_feature.py --list
python -B .agents/skills/feature-map-v2/scripts/search_feature.py "自动保存" "草稿恢复"
python -B .agents/skills/feature-map-v2/scripts/search_feature.py --body "保存失败"
python -B .agents/skills/feature-map-v2/scripts/search_feature.py --path src/drafts/storage.ts
python -B .agents/skills/feature-map-v2/scripts/check-feature-map.py
```

查询按子串匹配，每个参数是一条线索。将长问题拆成短语，多词保留各自的候选，优先展示同时匹配的结果。默认查全局名称、关键词、章节标题和局部别名，未命中的词再查正文。结果中的“专题”只表示全局命中。需要定位词语所在段落时，用 `--body` 对所有词补查正文。`--path` 用仓库相对路径反查首读入口和正文引用，不能代替源码调用方搜索。

## 开发与维护

- **只读问答、定位和审查**发现错误或缺漏时报告依据，不改文件。明确的专项校准或按变更排查时读[校准指南](reference/audit-guide.md)。
- **修改前**明确触发条件、预期结果、保留的约束和共享调用方。用源码解释现状，用用户明确要求和有效契约判断预期。两者冲突时列出具体差异，不把当前缺陷写成要求。
- **修改后**用现有验证入口检查受影响行为。按实际 diff 反查引用，同时搜索旧行为、旧路径和符号。导航受影响或已授权维护文档时，按[写作指南](reference/writing-guide.md)只更新相关内容，检查结构和关键职责。无变化时不制造文档改动。
- 交付时区分源码核对、实际运行结果和未确认事项。保留他人修改，提交记录和单次验证过程留在交付说明中。
