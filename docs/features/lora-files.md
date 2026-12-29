---
section_aliases:
  选择目录与刷新文件: [output, safetensors, getLoraFilesInfo, /api/lora/files]
  预览并按序号重命名: [rename, plan_renames, /api/lora/rename, 文件已变化]
  生成与复制效果对比提示词: [generate_lora_tags, 复制提示词, 复制失败]
---

# LoRA 文件重命名与效果对比提示词

[返回功能导航](../feature-map.yaml)

[页头](../../app/src/App/__internal__/Header/Header.tsx)在普通工作台和独立分析会话中都提供 LoRA 文件工具。[App](../../app/src/App/App.tsx) 传入会话的 `loraOutputDir`，工具独立于数据集流水线。

## 选择目录与刷新文件

[LoraToolsPage](../../app/src/Pages/LoraToolsPage/LoraToolsPage.tsx) 默认读取仓库的 `output/`。输入其他本地目录后需点击“刷新文件”才切换查询，改动目录后暂时禁用重命名和复制。[server.py](../../webui/server.py) 的 `GET /api/lora/files` 读取目录顶层的 `.safetensors` 文件，同时返回改名预览和当前文件的提示词。

## 预览并按序号重命名

[rename.py](../../tools/lora/rename.py) 的 `plan_renames` 按前缀分组，按数字序号从小到大排列，无序号的同前缀文件排在最后。每组从 0 连续编号，目标被改名范围外的文件占用时拒绝生成计划。

仅在点击重命名后，[client.ts](../../app/src/api/client.ts) 才把目录、当前预览和会话令牌提交到 `POST /api/lora/rename`。`rename_files` 重新计算计划，和预览不一致时要求刷新。执行时先改成临时文件名，再改成目标名，发生 I/O 错误时尝试回退。成功后页面重新读取列表。

## 生成与复制效果对比提示词

[prompts.py](../../tools/lora/prompts.py) 的 `generate_lora_tags` 只选取符合 `名称-序号.safetensors` 的文件，跨前缀按数字序号、文件名排序，每行生成一条权重为 1 的提示词。[LoraToolsPage](../../app/src/Pages/LoraToolsPage/LoraToolsPage.tsx) 通过浏览器剪贴板复制，失败时用 [Toast](../../app/src/components/Toast/Toast.tsx) 提示从只读文本框手动复制。

可用临时目录放置同前缀的带序号和无序号文件，核对预览、执行后的文件名和提示词列表。
