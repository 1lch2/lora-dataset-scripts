# 训练集导出、共享角色标签整理与旧工具迁移

[返回功能导航](../feature-map.yaml)

核对日期为 2026-12-06。覆盖导出入口、工作标签与身份前缀、文件命名、再次导出和旧工具迁移。数据集处理统一从 WebUI 使用。

## 训练集导出

- [app/src/App/__internal__/Header/Header.tsx](../../app/src/App/__internal__/Header/Header.tsx) 在标签编辑和标签检查页提供“导出训练集”。未保存的单图草稿先由 `useReview.guardDraft` 处理。[ExportDialog](../../app/src/App/__internal__/ExportDialog/ExportDialog.tsx) 按全数据集汇总样本、待审及标签状态，展示按源图的份数、输出目录、清理规则与已登记文件的更新风险。确认后才发起导出，源文件指纹与输出冲突仍在执行时验证。[webui/server.py](../../webui/server.py) 从 `/api/edit` 接收 `action=export`，执行受运行锁保护的后台任务。
- [core/dataset_pipeline/core.py](../../core/dataset_pipeline/core.py) 的 `Run.export` 读取当前工作标签，检查来源指纹、待审候选及已接受样本的标签有效性。未替换底图的导入完整图直接复制源文件，已替换底图的完整图复制当前底图。两者都沿用原始文件名、扩展名与相对目录，并按已登记名称导出同名 TXT。新裁片使用生成名称和 PNG。
- `Run.export` 先在工作目录暂存结果，再用临时文件替换输出。输出中存在未登记文件时会报错。已登记的同名文件按当前结果更新，不再产生的旧登记文件会被移除。对已登记文件按路径判断归属，外部修改过的文件也按此处理。写入前保存 `export_pending`，使中断后的重导出能识别部分写入的结果。
- `Run.export` 根据内置词表和数据集配置清理角色及变体标签，保留人工补充的触发词，并从暂存的训练标签中移除 `rating:g`、`rating:s`、`rating:q` 和 `rating:e`。共享 [core/dataset_pipeline/edit_caption.py](../../core/dataset_pipeline/edit_caption.py) 在暂存标签目录整理 `角色名 (作品名)` 前缀，接收显式传入的暂存目录和作品名。

## 旧工具迁移

- 历史自动流程的内部处理方法保留，用于兼容已有运行记录及回归验证。处理入口见[检测与裁框](crop-processing.md)。
- [数据集工具的批量处理](dataset-tools.md)：网页缩放、镜像、去重采用显式选择范围和另存语义，不覆盖或移动原始素材。
- [审核前端](review-app.md) 在网页提供批量前置、追加、删除和替换，预览后应用到工作 TXT。
- [LoRA 文件工具](lora-files.md)：网页重命名和对比提示词。

现有验证：[test_preprocess.py](../../tests/test_preprocess.py) 覆盖处理、审核及导出主流程，[test_datasets.py](../../tests/test_datasets.py) 覆盖原图片格式、文件名与打标传输保留；不再单独验证历史缩放实现与缓存分支。分析内部进程见[数据集分析](dataset-analysis.md)。
