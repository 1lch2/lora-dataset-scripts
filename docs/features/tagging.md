---
section_aliases:
  首次打标和重新打标: [start_tag, 确认覆盖, 打标设置, 打标失败, Forge 缺少打标模型]
  未打标筛选与局部重打: [单图重新打标, 批量重新打标, 裁切后补打标, 勾选, selections]
  分数与工作标签: [tag.evidence, meta, highres, masterpiece, 共同支持, 过滤标签, /tagger/v1/interrogate]
  全部结果与单图标签排序: [缩略图, 按数量排序, 字母顺序, 置信度条, 多列标签, 色阶, 图例, 标签字体, Fira Sans]
  阈值调整与写入范围: [filter_tagging, 当前筛选, 应用至]
  重新导入源 TXT: [restore_captions, 图片 + TXT, 恢复TXT]
  图片内容分级: [rating, NSFW, 未分级]
---

# 单模型与混合打标

[返回功能导航](../feature-map.yaml)

覆盖 WD、PixAI 单模型与混合打标、分数预览、工作标签写入及源 TXT 恢复。已有标签可直接进入[标签编辑](review-app.md)和[标签检查](tag-audit.md)。

## 首次打标和重新打标

在[增量批次](review-app.md#管理数据集中的新增数据与重做增量)中，打标、重新打标和阈值写入的范围均限本批样本。合并后从完整数据集全量重新打标将包含已合并样本。如需重做最近一批，可从管理页进入“重做增量”。

[TaggingPage](../../app/src/Pages/TaggingPage/TaggingPage.tsx) 从[顶栏](../../app/src/App/__internal__/Header/Header.tsx)进入。设置接口确认未配置 Forge 时，打标按钮禁用，点击“设置 Forge”可打开[系统设置](launcher.md#通用设置与数据集配置)。当前数据集有已接受样本且裁框已处理完才能启动。`handleStart` 拦截未保存的裁框。“打标设置”用于选择模型，右上角的打标按钮显示本次范围和数量。目标中有旧标签时先确认覆盖人工编辑和已应用的检查修订，可按 Esc 取消。

[server.py](../../webui/server.py) 的 `start_job` 校验图片准备状态、待审裁框和覆盖确认 `replaceConfirmed`。打标页提交 `start_tag` 和 `tagging` 参数，由 `process_job` 调用 [tag_run](../../dataset_pipeline/tagging.py)。省略 `selections` 时处理全部活跃源图的已接受样本，同时省略 `tagging` 的旧请求仍走 `Run.tag_all`。打标、阈值写入和恢复源 TXT 均受会话与任务互斥保护。

任务先查询 Forge 的 `/tagger/v1/interrogators`，缺少所选模型时启动推理前即报错。逐图检查源图指纹并使用同一底图推理。任一模型失败保留该样本旧标签，已成功样本逐个保存。启动请求异常由页面报告，后台任务失败由 [useReview](../../app/src/review/useReview.ts) 打开[工作台错误弹窗](review-app.md)。任务结束后重新读取完整状态，读取失败可重试，部分成功时仍可查看有效结果。

## 未打标筛选与局部重打

点开单个样本后，可在“当前图片”旁[按源图删除数据与撤销删除](review-app.md#按源图删除数据与撤销删除)。选中裁片时，删除范围也包含同一源图的完整图和其他裁片。

左侧列出全部已接受样本。点击“未打标”查看 `tag_current` 为假的完整图和裁片，包括新增裁片、[改框后旧标签失效](../../dataset_pipeline/core.py)的裁片和[替换底图](review-app.md#裁切主体与恢复原始图)后清空标签的完整图。“未分级”只匹配有有效结果但缺少内容分级的样本。[缩略图](review-app.md#工作区缩略图与大图预览)取当前底图与裁框，未打标裁片的大图通过 `/image?kind=crop` 即时裁出，不读取旧打标图。

[taggingRange](../../app/src/Pages/TaggingPage/TaggingPage.tsx) 优先处理勾选项。没有勾选时，单图视图处理当前图，“全部结果”视图处理当前筛选，清除筛选后处理全部样本。切换筛选会清空勾选，进入“未打标”同时返回汇总视图，可直接补齐全部缺失结果。打标结束后保留筛选，已成功的样本离开未打标列表。空列表不能启动任务。

局部任务通过 `selections` 指定源图和候选 ID。[selected_samples](../../dataset_pipeline/tagging.py) 校验并去重，拒绝空选择、非活跃源图和未接受的候选。覆盖确认、进度、推理和工作标签写入只涉及目标样本。旧标签已失效但仍存在时也需确认覆盖。勾选不改变阈值写入范围。

## 分数与工作标签

[ForgeClient.interrogate](../../dataset_pipeline/forge.py) 通过 `/tagger/v1/interrogate` 请求 WD EVA02 Large v3 或 PixAI v1.0。两模型均以 0.01 为采集下限。[tagging.py](../../dataset_pipeline/tagging.py) 的 `normalize_scores` 规范化后只保留高于 0.01 的有效分数。PixAI 分数另按[类别表](../../data/tags/pixai-tagger-v1.0/README.md)排除 `highres` 等 meta 标签及 `masterpiece`，该过滤不作用于 WD。

原始分数按模型存入 `tag.evidence.scores`。`merged_tags` 保留达到任一模型独立下限或同时达到两项共同支持下限的标签。随后按[裁框冲突规则](crop-processing.md)移除冲突的 `full body`。打标模式和过滤参数存入 `tagging_options`，工作 TXT 和 manifest 保留当前结果，旧标签记录进入 `tag_history`。

## 全部结果与单图标签排序

[TaggingPage](../../app/src/Pages/TaggingPage/TaggingPage.tsx) 只汇总已接受且 `tag_current` 的样本。[previewSampleTags](../../app/src/Pages/TaggingPage/taggingUtils.ts) 对有模型证据的样本按预览阈值和裁框冲突重算，单个标签取两模型较高分。无模型证据时展示去重后的工作标签，无置信度条。

“全部结果”逐图汇总，方括号显示包含标签的图片数，取保留结果中最高的分数。默认按数量降序，同数按字母升序。点击缩略图或按左右方向键切到单图，默认按字母升序。两种视图分别保存排序，有分数时可按置信度排序。按空格打开[共享预览](review-app.md)，按当前分级筛选切图，不改变阈值应用对象。[App](../../app/src/App/App.tsx) 按运行目录为页面指定 `Activity` 的 key，切页保留浏览状态，切换数据集重建页面。

[sortTags](../../app/src/components/TagResultList/tagResults.ts) 排序后由 [TagResultList](../../app/src/components/TagResultList/TagResultList.tsx) 自动分列，[蓝色细条](../../app/src/components/TagResultList/styles.module.css)的长度和深浅表示置信度。[右栏](../../app/src/Pages/TaggingPage/styles.module.css)展开设置后整体滚动。打标结果和分级标签与[标签编辑](review-app.md)共用[标签字体样式](../../app/src/App/styles.module.css) `reviewTagFont`。项目随附 Fontsource 的 [Fira Sans 400 拉丁字符 WOFF2](../../app/public/assets/fonts/fira-sans/fira-sans-latin-400-normal.woff2) 和 [OFL 许可证](../../app/public/assets/fonts/fira-sans/OFL.txt)，中文回退到系统字体。

## 阈值调整与写入范围

[TaggingPage](../../app/src/Pages/TaggingPage/TaggingPage.tsx) 的 `ranges` 仅包含有模型证据的样本。四项下限可在 0.01–1.00 间调整，先预览再应用到当前图片、当前分级筛选或全部有效模型结果。“全部结果”默认写入全部有效样本，有分级筛选时默认写入当前筛选。选择单图时默认只写入当前图，分级筛掉当前图时回到全部结果并改为写入当前筛选。取消时恢复面板打开前的阈值。至少一个目标的已存阈值与预览不同才可应用。确认后发送 `filter_tagging`，由 `selections` 列出目标。

[apply_filters](../../dataset_pipeline/tagging.py) 先去重并检查全部目标，再用已保存分数重建工作标签，保留分级和自动移除项，清空原编辑操作。写入会覆盖人工编辑和已应用的检查修订。降低阈值可恢复留存在证据中的标签。

## 重新导入源 TXT

合并后的增量工作副本没有导入来源 TXT，`restore_captions` 会跳过这些副本。

仅“图片 + TXT”数据集提供此操作。[handleRestore](../../app/src/Pages/TaggingPage/TaggingPage.tsx) 确认后提交 `restore_captions`。[后端](../../dataset_pipeline/tagging.py) 先校验所有活跃源图，若已替换主体底图或源图指纹变化则拒绝恢复。跳过缺少同名 TXT 的图片，全部缺少时报错。只覆盖有同名 TXT 的完整图工作标签，恢复后的记录不含模型分数。裁片和导入来源文件不变。成功后清除分级筛选并刷新结果，保留仍可用的当前图片。[普通刷新与重复导入](review-app.md)保留未变化样本的工作编辑。

## 图片内容分级

[ForgeClient.interrogate](../../dataset_pipeline/forge.py) 读取单图响应的 `caption.tag` 和 `caption.rating`。单模型打标使用该模型的分级，混合打标使用 PixAI 分级。[rating_tag](../../dataset_pipeline/tagging.py) 以达到 0.41 的唯一最高分为准，将结果映射为 `rating:g`、`rating:s`、`rating:q` 或 `rating:e`，并随工作标签写入 TXT。缺少有效分数或最高分并列时，样本显示未分级。现有数据集可通过正常打标生成分级。

分级筛选限制缩略图列表和“当前筛选”的写入范围。“全部结果”仍汇总所有有效样本，包括导入的工作标签。[server.py](../../webui/server.py) 在 `/api/state` 中将四种分级标签拆到 `ratingTags`，编辑和应用阈值保留已有分级。[外部模型筛选](tag-audit.md#外部检查范围)独立读取工作分级，不沿用打标页选择。[Run.export](../../dataset_pipeline/core.py) 从最终训练集 TXT 过滤这四个标签。清理与写入规则见[训练集导出](dataset-utilities.md#工作标签首个标签和角色触发词)。

## 验证边界

现有回归入口：[test_preprocess.py](../../tests/test_preprocess.py)、[test_tag_editing.py](../../tests/test_tag_editing.py)、[test_datasets.py](../../tests/test_datasets.py)。这些测试聚焦打标、标签编辑与导出主流程，以及导入图片原格式与传输保留。双模型推理与阈值交互需另做 HTTP 和浏览器验证，不能由前端构建推断已运行模型。
