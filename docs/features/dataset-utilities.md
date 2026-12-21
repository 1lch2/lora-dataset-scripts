# 训练集导出、角色标签整理与输出文件保护

[返回功能导航](../feature-map.yaml)

核对日期为 2026-12-21。覆盖导出设置、质量分档、清单预览、工作标签与身份前缀、文件命名、再次导出和中断恢复。数据集处理统一从 WebUI 使用。

## 训练集导出

- [app/src/App/__internal__/Header/Header.tsx](../../app/src/App/__internal__/Header/Header.tsx) 按已加载数据集的已接受样本决定各页签顶栏是否显示“导出训练集”。任一样本已有打标结果、导入的同名 TXT 或手动补充的标签即可显示。[datasets.py](../../core/dataset_pipeline/datasets.py) 的 `import_sources` 用 `missing_caption` 标识缺少源 TXT 的占位记录。[useReview](../../app/src/review/useReview.ts) 先通过 `guardDraft` 处理未保存的单图或裁框草稿，确认后提交整个数据集的导出任务。成功后关闭导出弹窗，通过 [Toast](review-app.md) 和状态栏显示导出组数与实际输出位置。
- [ExportDialog](../../app/src/App/__internal__/ExportDialog/ExportDialog.tsx) 分为导出设置、质量分档和导出检查。前两页通过“下一步”切换，检查页提供“导出”。设置页选择父目录、维护档位并预览路径，默认档位及名称和次数校验见 [exportSettings.ts](../../app/src/App/__internal__/ExportDialog/exportSettings.ts)。分档页默认筛选“未分档”，使用 `imageKey` 按源图与候选组合多选，通过档位 ID 关联样本，改名保留关联。
- 检查页通过 [client.ts](../../app/src/api/client.ts) 的 `previewExport` 向 `/api/edit` 请求 `action=preview_export`。只读清单逐样本显示源文件、类型、导出文件名和目录，提示未分档、井号替换和重名加序号。清单筛选不改变实际导出范围。
- [webui/server.py](../../webui/server.py) 在 `/api/state` 返回各位置的登记摘要并记录可用样本的缩略图来源。`/image?kind=thumbnail` 携带 `candidate` 时读取完整底图或按工作图裁框生成预览。`/api/edit` 的 `action=export` 接收 `exportSettings`，预检后执行受运行锁保护的后台任务。
- [core/dataset_pipeline/core.py](../../core/dataset_pipeline/core.py) 的 `Run.export_target` 校验父目录并追加默认数据集目录名，`_quality_folders` 解析各样本对应的 `<重复次数>_<档名>`。未分档的样本平铺在数据集目录，已分档的只放入对应子目录。成功后 `export_settings` 按数据集保存位置和分档。默认的 `config.output_dir` 继续供导入及[删除数据集](review-app.md)使用。
- `Run.preview_export` 和 `Run.export` 共用 `_export_pairs` 计算图片与 TXT 的相对路径。完整图沿用原名和扩展名，新裁片使用生成名称和 PNG。先把文件名中的每个 `#` 替换为 `_`，再按目录检查主文件名冲突，图片和 TXT 同步加序号。预览检查待审候选和标签有效性，正式导出还会验证来源指纹和输出冲突。未替换底图的导入完整图直接复制源文件，已替换底图的完整图复制当前底图。
- `Run.export` 在工作目录暂存结果，再逐文件替换输出。`export_dir` 对应当前的 `exports` 和中断恢复清单 `export_pending`，其他位置按路径保存在 `export_history`。旧版登记归属默认位置。切换位置保留上次结果，同位置会更新或移除已登记文件（含外部修改），并清理移除文件后留下的空目录。未登记文件或目录内的链接会阻止导出。
- `Run.export` 根据内置词表和数据集配置清理角色及变体标签，保留人工补充的触发词，并从暂存的训练标签中移除 `rating:g`、`rating:s`、`rating:q` 和 `rating:e`。共享 [core/dataset_pipeline/edit_caption.py](../../core/dataset_pipeline/edit_caption.py) 在暂存标签目录整理 `角色名 (作品名)` 前缀，角色名取自每张源图的 `group`，作品名取自[当前数据集](review-app.md)的 `config.copyright`。修改作品名后需重新导出，工作 TXT 不变。

## 相关操作和验证

独立的[批量图片处理](dataset-tools.md)使用新输出目录。[标签编辑](review-app.md)写入工作 TXT，重新导出后才会更新训练集。

现有验证入口包括 [test_preprocess.py](../../tests/test_preprocess.py) 的审核及导出主流程，以及 [test_datasets.py](../../tests/test_datasets.py) 的图片格式、文件名和打标传输检查。
