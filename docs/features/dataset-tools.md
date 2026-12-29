---
section_aliases:
  数据集工具与左侧导航切换: [二级导航, 导航图标, datasetSection]
  训练估算与每轮步数: [Max Epoch, Batch Size, repeat, 训练轮数, training-scan, 没有可计入的图片]
  读取角色触发词的标签频次: [training-tags, 标签统计已过期]
  用标准参考图生成检查点例图提示词: [/api/tools/training-image, /api/tools/training-description, /api/tools/training-triggers, 分析触发词, 角色触发词]
  批量处理的扫描范围和图片勾选: [处理工具, 包含子目录, 仅选择筛选结果]
  批量去重与保留图片: [图片去重, deduplicate, 哈希距离, 只导出去重结果]
  短边缩放和水平镜像: [resize, reverse, 镜像翻转]
  预览失效、确认另存与取消任务: [/api/tools/preview, /api/tools/execute, /api/tools/cancel, 生成处理预览, DatasetToolsJob, 输入图片或标签已变化, 处理失败]
---

# 数据集导航与工具

[返回功能导航](../feature-map.yaml)

从顶栏“数据集”查找训练轮数估算、角色触发词、批量图片处理及其他工具的入口。

## 数据集工具与左侧导航切换

[DatasetToolsPage](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx) 的 `SECTIONS` 定义训练估算、[已导出数据集](dataset-utilities.md)、批量处理、[数据集分析](dataset-analysis.md)、[图像降噪和降噪设置](scunet-denoise.md)及[去除GPT水印（实验性）](image-denoise.md)。独立分析会话禁用 Forge 图像工具及降噪设置。

[useReview](../../app/src/review/useReview.ts) 保存 `datasetSection`。[App](../../app/src/App/App.tsx) 让独立分析会话或带 `?analysis` 的链接直达分析，其他会话默认选中训练估算。切换子页或顶级页签时工具面板保持挂载。后台打标完成时保留当前工具页，本次弹窗导出成功则选中 `exports` 并传入 `completedExport`。

[SideTabLayout](../../app/src/components/SideTabLayout/SideTabLayout.tsx) 为数据集和[标签检查](tag-audit.md)提供侧栏与键盘导航，图标与[顶栏](../../app/src/App/__internal__/Header/Header.tsx)共用 [NavigationIcon](../../app/src/components/NavigationIcon/NavigationIcon.tsx) 和[图标定义](../../app/src/components/NavigationIcon/icons.tsx)。

## 训练估算与每轮步数

[TrainingPage](../../app/src/Pages/DatasetToolsPage/TrainingPage/TrainingPage.tsx) 从已有数据集选择来源或导出目录，也可输入训练集根目录。普通会话支持浏览目录。路径变化清空扫描和标签结果，修改训练参数直接在前端重算。

[tools/dataset.py](../../tools/dataset.py) 的 `scan_training` 由 [server.py](../../webui/server.py) 的 `POST /api/tools/training-scan` 调用。只统计一级子目录内直接存放的 PNG、JPG、JPEG、WebP 和 BMP 文件，目录名按下划线分隔的首段须为正整数。根目录图片和无效目录另列，不计入估算。[导出时未分档的图片](dataset-utilities.md#导出设置质量分档和未分档图片)放在根目录，也适用此规则。

`estimate` 按单卡、梯度累积 1、未分桶估算。重复后张数除以 Batch Size 向上取整得到每轮步数，再从保存与出图间隔的正整数倍中选总步数最接近目标的轮数，使末轮同步出图。此处只计算建议值，不启动训练或出图。扫描用例见 [test_datasets.py](../../tests/test_datasets.py) 的 `training_scan`。

## 读取角色触发词的标签频次

切到“角色触发词”时若已有目录且尚未读取标签，TrainingPage 会请求 `/api/tools/training-tags`。[webui/training.py](../../webui/training.py) 的 `training_snapshot` 也会匹配手填的已登记来源路径。若同一来源对应多个数据集，需从列表明确选择。

[tools/training_tags.py](../../tools/training_tags.py) 的 `collect_tags` 在已有工作标签记录或仅本地标记时，只取当前有效的已接受工作样本。直接读取目录时优先取有图片的有效重复子目录，否则读根目录同名 TXT。每张有普通标签的图片每词计一次，不按重复次数加权。分级仅供图片外发校验。

[server.py](../../webui/server.py) 在内存中保留最近几次统计，扫描标识失效时需重新读取标签。取图和请求模型时会校验所选图片，发送前还会重算快照核对样本及外发限制。相关验证见 [test_training_tags.py](../../tests/test_training_tags.py)。

## 用标准参考图生成检查点例图提示词

[TriggerPanel](../../app/src/Pages/DatasetToolsPage/TrainingPage/__internal__/TriggerPanel/TriggerPanel.tsx) 用 `/api/tools/training-image` 预览参考图。可以手填描述或通过 `/api/tools/training-description` 生成，再由 `/api/tools/training-triggers` 分析外貌、服装和装饰，编辑并复制例图提示词。换图清空描述和结果，改描述清空结果。

[tools/training_prompts.py](../../tools/training_prompts.py) 复用[标签检查](tag-audit.md)的模型请求、代理与图片预处理。两步可分别选择本地或外部模型。修改[通用设置](launcher.md)中的共享模型无需重新读取标签，[training_request](../../webui/training.py) 发送前核对当前模型设置和授权。

- 外发参考图要确认端点、模型和 SFW。仅本地图片、含 `rating:q` 或 `rating:e` 的图片，以及不符合已保存外部筛选条件的图片会被拦截。
- 第二步单独确认外发文字，只发送参考描述、参考标签、有效图片数和普通标签频次。结果限定在训练集标签中，跨组去重并过滤常见非角色标签，不改写工作 TXT。

模拟模型请求与外发限制用例见 [test_training_prompts.py](../../tests/test_training_prompts.py)。

## 批量处理的扫描范围和图片勾选

[BatchProcessingPage](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/BatchProcessingPage.tsx) 可选择已导入数据集的来源目录、当前审核数据集或自定义目录。[scan_files](../../tools/dataset.py) 按“包含子目录”扫描，页面初始选中扫描结果。切换目录或递归选项后需重新扫描。按子目录和相对路径筛选不改变已选图片，可仅选择筛选结果、追加、逐张勾选或清空。

[api.ts](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/api.ts) 与 [types.ts](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/types.ts) 定义请求和结果。[server.py](../../webui/server.py) 校验 `/api/tools/scan`、`/api/tools/preview`、`/api/tools/execute`、`/api/tools/cancel` 的 POST 会话令牌，页面激活时轮询 `/api/tools/status`。

### 批量去重与保留图片

[DatasetToolsJob.prepare](../../tools/dataset.py) 按相对路径排序，使用 OpenCV 灰度 8×8 平均哈希。以首张未分组图片为基准，归入与它距离不超过阈值的后续未分组图片，每组保留字节数最大的一张。默认阈值 10，可设 0–64，0 也只表示哈希一致。

[批量处理页](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/BatchProcessingPage.tsx) 预览每组保留项和重复项。分离保存输出到 `kept/` 与 `duplicates/`，只导出去重结果则跳过重复项。原图保留。只想查看重复统计时可用[数据集分析](dataset-analysis.md#亮度重复图姿势采样和标签统计)，两处的相似度算法不同。

### 短边缩放和水平镜像

[DatasetToolsJob.prepare 与 process](../../tools/dataset.py) 根据[处理参数](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/BatchProcessingPage.tsx)决定输出。短边目标默认 1280，可设 1–16384。短边达到目标才按比例用 LANCZOS 缩小，尺寸取整数。尺寸不变时按原字节复制，不做模型超分。水平镜像先校正 EXIF 方向再翻转，TXT 原样复制，方向标签需人工复核。

### 预览失效、确认另存与取消任务

[BatchProcessingPage](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/BatchProcessingPage.tsx) 用 `previewCurrent` 比对扫描选项、处理参数、输出目录、选择范围和预览 ID。仅就绪且匹配时允许确认另存。[DatasetToolsJob](../../tools/dataset.py) 每个服务同时只运行一个批量处理任务。预览和执行在后台线程运行，服务重启后需要重新扫描和预览。

预览拒绝路径越界、符号链接、目录联接、多帧图片或多个同名 TXT。执行前校验预览中的图片和已有 TXT 指纹，变化时停止。输出须为与输入不重叠的新目录，保留相对路径、文件名及同名 TXT。取消或执行失败时已另存的文件保留，页面显示错误与输出目录，重试时需要避开已创建的目录。[服务端](../../webui/server.py) 在生成预览和另存期间拒绝删除数据集。
