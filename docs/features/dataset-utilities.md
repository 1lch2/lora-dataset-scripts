---
section_aliases:
  训练集导出入口和草稿确认: [导出训练集, 导出按钮不显示, missing_caption, guardDraft]
  导出设置、质量分档和未分档图片: [导出位置, dataset-ready, 平铺, 重复次数, lora-scripts, export_settings, ExportDialog]
  增量更新数据集与重做上批: [更新数据集, 追加导出, 增量导出, 初次合并导出, 重做替换, incremental_files]
  导出检查、清单预览和文件名调整: [导出确认, 导出清单, preview_export, Kaggle, 井号替换, 方括号, 花括号, 原文件名, 文件重名, 文件名过长]
  工作标签、首个标签和角色触发词: [edit_caption, drop_tags, 角色标签, 作品名, 版权名, 分级标签]
  导出失败、覆盖与中断恢复: [Run.export, 导出覆盖, export_history, export_pending, 重新导出, 未登记文件]
  已导出数据集的标签频次与文件清单: [导出记录, ExportsPage, /api/exports, export_snapshot, completedExport]
---

# 训练集导出、角色标签整理与输出文件保护

[返回功能导航](../feature-map.yaml)

从顶栏导出当前数据集的全部有效已接受样本，或在[增量批次](review-app.md)中更新数据集。在“数据集 → 已导出数据集”查看各位置的成功记录。仅需另存部分图片时可使用[批量图片处理](dataset-tools.md)。

## 训练集导出入口和草稿确认

[Header](../../app/src/App/__internal__/Header/Header.tsx) 的 `showExport` 要求已加载数据集，且至少一份已接受样本有打标结果、导入的同名 TXT 或手动补充的标签。[import_sources](../../dataset_pipeline/datasets.py) 用 `missing_caption` 标识缺少源 TXT 的占位记录，空占位本身不会触发显示。任务处理期间按钮禁用。

点击“导出训练集”后，[useReview](../../app/src/review/useReview.ts) 通过 `guardDraft` 处理未保存的单图或裁框草稿，再打开导出弹窗。标签页筛选、分档筛选和清单筛选都不缩小实际导出范围。

## 导出设置、质量分档和未分档图片

[ExportDialog](../../app/src/App/__internal__/ExportDialog/ExportDialog.tsx) 按数据集读取上次成功保存的 `export_settings`。选择父目录、维护档位后进入分档页。默认档位及名称和次数校验见 [exportSettings.ts](../../app/src/App/__internal__/ExportDialog/exportSettings.ts)。分档页默认筛选“未分档”，`imageKey` 区分同一源图的候选，多选可跨筛选保留。样本与档位 ID 关联，改名保留关联。尚有已选图片时，需先分档或清空选择才能预览。

[Run.export_target](../../dataset_pipeline/core.py) 校验父目录并追加默认数据集目录名。默认位置由 [datasets.py](../../dataset_pipeline/datasets.py) 的 `config.output_dir` 指向 `dataset-ready` 下的目录，供导入和[删除数据集](review-app.md)使用。自定义位置需填绝对路径，各导出目录不能互相包含。

`_quality_folders` 将已分档样本放入 `<重复次数>_<档名>` 子目录，普通导出时未分档样本平铺在数据集根目录。[训练估算](dataset-tools.md#训练估算与每轮步数)只计入带有效重复次数的一级子目录。

## 增量更新数据集与重做上批

[ExportDialog](../../app/src/App/__internal__/ExportDialog/ExportDialog.tsx) 在增量模式显示“更新数据集”。本次写入的所有样本都要完成质量分档，沿用普通导出的角色触发词和标签清理规则。[Run.export_target 和 _export_sources](../../dataset_pipeline/core.py) 同时校验预览和正式写入的范围。

- 从未导出时，分档页同时列出原有和新增样本，首次导出一起写入所选位置。若原有样本还有异常、待审裁框或失效标签，先返回原数据集处理。
- 已经导出时，仅向最近一次成功导出的目录追加本批样本。保留原有档名和重复次数，可添加新档。原文件不改写，重名时为新图片和 TXT 一起加序号。成功后合并分档和文件登记，并按保留的 TXT 与本批新 TXT 统计标签。
- 重做最近一批时默认展示全部本批样本，检查页可展开查看将替换和移除的旧文件。[Run._incremental_outputs](../../dataset_pipeline/core.py) 只允许替换 `incremental_files` 登记的本批文件。原批次工作记录或待替换文件被外部修改时停止更新。重新分档或删除裁片后清理失效文件，保留其他样本及其分档。后续普通全量导出也会按最近一批源图更新这份清单。

[Run.export](../../dataset_pipeline/core.py) 在写入前将目标、分档和待写文件保存到当前批次。中断后从同一批次和位置继续，核对已写入文件与登记摘要后重试。重做期间或批次写入中断时，普通全量导出暂不可用。成功后由 `finish_incremental` 将工作样本和导出记录一同并入主数据集。

## 导出检查、清单预览和文件名调整

[ExportDialog](../../app/src/App/__internal__/ExportDialog/ExportDialog.tsx) 在检查页通过 [client.ts](../../app/src/api/client.ts) 的 `previewExport` 向 `/api/edit` 提交 `action=preview_export`。样本异常、待审裁框、标签缺失或过期时需先处理。清单列出源文件、类型、导出文件名与目录。页面核对返回的样本键，预览成功且未在更新时才能确认导出。

[server.py](../../webui/server.py) 在 `/api/state` 返回各位置的登记摘要并记录可用样本的缩略图来源。`/image?kind=thumbnail` 带 `candidate` 时读取完整底图或按工作图裁框生成预览。预览请求核对当前运行目录和后台任务状态。

[Run.preview_export 与 Run.export](../../dataset_pipeline/core.py) 共用 `_export_pairs`。开启 `preserve_filename` 的完整图沿用原名和扩展名，未替换底图时复制源文件，已替换时复制当前底图。新裁片使用生成名称和 PNG。正式导出还会核对源文件指纹和输出冲突。

普通导出、首次合并、增量追加和重做都由 `_export_image` 计算本次写入的文件名。[Kaggle 文件名规则](../../PREPROCESS.md#导出与中断恢复)应用于图片和 TXT 共用的主文件名。先替换特殊字符、避开上传器忽略的名称，再按分档目录和扩展名计算可用的 UTF-8 字节数。同目录重名时为序号留出空间，缩短后再次检查冲突。增量更新还会避开保留文件的主文件名。

检查页按后端返回的 `replaced`、`shortened`、`numbered` 标记统计和筛选调整项。同一组可有多种调整。可能影响上传的自定义分档目录通过 `unsafeFolders` 提示，保持原名。

## 工作标签、首个标签和角色触发词

[Run.export](../../dataset_pipeline/core.py) 重读工作标签，在工作目录中暂存训练图片和 TXT。`caption_tags` 过滤[内容分级](tagging.md)，再按角色词表和 `drop_tags_override` 或 `drop_tags` 移除标签，保留 `manual_additions` 识别的人工补充词。

[edit_caption.py](../../dataset_pipeline/edit_caption.py) 在暂存标签中整理 `角色名 (作品名)` 前缀，角色名取自每张源图的 `group`，作品名取自[当前数据集](review-app.md)的 `config.copyright`。导出时的清理不回写工作 TXT。修改作品名或通过[标签编辑](review-app.md)调整工作标签后需重新导出。例图提示词另见[训练估算中的角色触发词](dataset-tools.md#用标准参考图生成检查点例图提示词)。

## 导出失败、覆盖与中断恢复

[useReview](../../app/src/review/useReview.ts) 的 `confirmExport` 通过 `/api/edit` 提交 `action=export`、运行目录和导出设置。启动请求被拒绝时错误留在弹窗。[server.py](../../webui/server.py) 预检后在运行锁内执行后台任务，失败时通过任务状态返回错误明细，由 `showFailure` 展示。

[Run.export](../../dataset_pipeline/core.py) 正式写入前要求源文件指纹一致、标签词表可读。`_check_export_files` 拒绝输出目录中的未登记文件、符号链接和目录联接。普通全量导出时，同一位置的已登记文件即使有外部修改，也会被更新或移除。更换位置时，旧目录保留原结果，各位置的登记分别存入 `export_history`，缺少位置记录时按默认位置处理。

完成暂存后先保存目标位置及 `export_pending` 清单，再逐文件复制到 `.tmp` 并替换目标，移除过期登记文件和留下的空目录。中断后在同一位置重新导出会清理登记的临时文件并重新写入。成功时更新 `exports`、保存设置和快照，清除 `export_pending`。

覆盖、故障恢复、分级过滤和审核主流程用例见 [test_preprocess.py](../../tests/test_preprocess.py)。图片格式、文件名和打标传输用例见 [test_datasets.py](../../tests/test_datasets.py)。

## 已导出数据集的标签频次与文件清单

[ExportsPage](../../app/src/Pages/DatasetToolsPage/ExportsPage/ExportsPage.tsx) 按运行目录与输出目录匹配记录，找不到时选第一项。切换记录不切换审核数据集。[ExportResults](../../app/src/Pages/DatasetToolsPage/ExportsPage/__internal__/ExportResults/ExportResults.tsx) 支持切换和搜索标签频次、文件清单。

[useReview](../../app/src/review/useReview.ts) 只在当前弹窗导出成功并重新取得运行状态后关闭弹窗，通过 [Toast](review-app.md) 提示导出组数，切换到 `exports`。[DatasetToolsPage](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx) 按 `completedExport.jobId` 重置结果页，刷新页面读到旧任务时不重复跳转。

[server.py](../../webui/server.py) 将 `GET /api/exports` 和 `GET /api/exports/detail` 交给 [datasets.py](../../dataset_pipeline/datasets.py) 的 `list_exports` 和 `export_detail`。每个位置只列最后成功登记的结果，跳过带 `export_pending` 的位置。详情只接受已登记的目录组合。

[Run.export](../../dataset_pipeline/core.py) 把导出时间、来源、作品名、额外移除标签、分档和最终 TXT 标签频次写入 `export_snapshot`。每图每词计一次，不按重复次数加权。图片与 TXT 配对和各档数量从清单还原。没有快照的旧记录只统计与登记摘要相符的 TXT，另列无法核对的数量。
