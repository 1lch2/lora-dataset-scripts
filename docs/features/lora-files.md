---
section_aliases:
  选择目录与刷新文件: [output, safetensors, getLoraFilesInfo, /api/lora/files]
  预览并按序号重命名: [rename, plan_renames, /api/lora/rename, 文件已变化]
  生成与复制效果对比提示词: [generate_lora_tags, 复制提示词, 复制失败]
  从元数据提取触发词与按最低频次复制标签: [ss_tag_frequency, metadata JSON, 标签频次, tag频次, 最高频次, 颜色条, 复制标签组, 无数据集]
---

# LoRA 文件重命名、效果对比提示词与触发词提取

[返回功能导航](../feature-map.yaml)

[页头](../../app/src/App/__internal__/Header/Header.tsx)在普通工作台和独立分析会话中都提供 LoRA 文件工具。[LoraToolsPage](../../app/src/Pages/LoraToolsPage/LoraToolsPage.tsx) 默认打开“重命名与效果对比”，可从侧栏切换到“提取触发词”。两个子页都无需打开数据集。

## 选择目录与刷新文件

“重命名与效果对比”使用 [App](../../app/src/App/App.tsx) 传入的 `loraOutputDir`，默认读取仓库的 `output/`。输入其他本地目录后需点击“刷新文件”才切换查询，改动目录后暂时禁用重命名和复制提示词。[server.py](../../webui/server.py) 的 `GET /api/lora/files` 读取目录顶层的 `.safetensors` 文件，同时返回改名预览和当前文件的提示词。

## 预览并按序号重命名

[rename.py](../../tools/lora/rename.py) 的 `plan_renames` 按前缀分组，按数字序号从小到大排列，无序号的同前缀文件排在最后。每组从 0 连续编号，目标被改名范围外的文件占用时拒绝生成计划。

仅在点击重命名后，[client.ts](../../app/src/api/client.ts) 才把目录、当前预览和会话令牌提交到 `POST /api/lora/rename`。`rename_files` 重新计算计划，和预览不一致时要求刷新。执行时先改成临时文件名，再改成目标名，发生 I/O 错误时尝试回退。成功后页面重新读取列表。

## 生成与复制效果对比提示词

[prompts.py](../../tools/lora/prompts.py) 的 `generate_lora_tags` 只选取符合 `名称-序号.safetensors` 的文件，跨前缀按数字序号、文件名排序，每行生成一条权重为 1 的提示词。[LoraToolsPage](../../app/src/Pages/LoraToolsPage/LoraToolsPage.tsx) 通过浏览器剪贴板复制，失败时用 [Toast](../../app/src/components/Toast/Toast.tsx) 提示从只读文本框手动复制。

可用临时目录放置同前缀的带序号和无序号文件，核对预览、执行后的文件名和提示词列表。

## 从元数据提取触发词与按最低频次复制标签

在[提取触发词](../../app/src/Pages/LoraToolsPage/TagExtractionPage/TagExtractionPage.tsx)选择或拖入一个文件。[readTagFrequencies](../../app/src/Pages/LoraToolsPage/TagExtractionPage/readTagFrequencies.ts) 在浏览器本地读取 `.safetensors` 的 8 字节长度和 JSON 头内的 `__metadata__`，不加载权重。也可选择单独保存的元数据 `.json`，支持直接的元数据对象和含 `__metadata__` 的完整文件头。文件头或独立 JSON 最大为 100 MB。

`ss_tag_frequency` 可为 JSON 字符串或已解析的分组对象。对每个分组的标签去除首尾空白，跳过空标签和零次记录，跨组累加同名标签的次数。高频标签可供挑选候选触发词。缺少频次字段或格式错误时显示原因，切换文件时清除上次结果。

与[打标页](tagging.md#全部结果与单图标签排序)共用[多列列表](../../app/src/components/TagResultList/TagResultList.tsx)和[排序规则](../../app/src/components/TagResultList/tagResults.ts)。默认按频次降序，同频按字母升序，可切换排序字段和方向。提取页的标签带有[细边框和蓝色色条](../../app/src/components/TagResultList/styles.module.css)。色条长度为标签频次除以当前文件汇总后的最高频次，排序和筛选不改变比例。

每次读取文件后，最低频次默认为最高频次的三分之一，向上取整。可手动调整，列表和复制都包含等于下限的标签。复制按当前顺序只取名称，以英文逗号和一个空格连接。下限无效或无匹配时禁用复制，剪贴板写入失败时可从只读文本框手动复制。

可用 `{"ss_tag_frequency":{"a":{"solo":5,"hat":2},"b":{"solo":3,"smile":6}}}` 保存为 JSON，核对默认最低频次为 3，`solo` 和 `smile` 的色条分别占 100% 和 75%，剪贴板内容为 `solo, smile`。
