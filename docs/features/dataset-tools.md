# 数据集导航与工具

[返回功能导航](../feature-map.yaml)

导航和已导出数据集入口核对日期为 2026-12-24。训练估算和角色触发词核对日期为 2026-12-20，其余入口核对日期为 2026-12-19。覆盖工具导航、训练估算、角色触发词、文件范围选择、后台预览和另存主链路。

## 入口

- [DatasetToolsPage](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx)：顶栏“数据集”的左侧导航，包含训练估算、[已导出数据集](dataset-utilities.md)、批量处理、[数据集分析](dataset-analysis.md)、[图像降噪和降噪设置](scunet-denoise.md)以及[去除GPT水印（实验性）](image-denoise.md)。常规会话默认打开训练估算，独立分析和 `?analysis` 直达分析，独立分析会话禁用 Forge 图像工具及降噪设置。
- [SideTabLayout](../../app/src/components/SideTabLayout/SideTabLayout.tsx) 提供“数据集”和[标签检查](tag-audit.md)共用的侧栏布局与键盘导航。两个页面在各自的 SECTIONS 中指定图标，与顶栏共用 [NavigationIcon](../../app/src/components/NavigationIcon/NavigationIcon.tsx) 和[图标定义](../../app/src/components/NavigationIcon/icons.tsx)。
- [BatchProcessingPage](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/BatchProcessingPage.tsx)：批量处理面板，选择已导入数据集的来源目录、当前审核数据集或自定义目录。输入目录同行可勾选“包含子目录”，扫描后按子目录、相对路径搜索和逐张勾选确定范围。筛选与选择分离，提供仅选筛选结果、追加筛选结果及清空选择。
- [api.ts](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/api.ts)、[types.ts](../../app/src/Pages/DatasetToolsPage/BatchProcessingPage/types.ts)：文件扫描、预览、执行、取消、状态轮询协议。
- [App](../../app/src/App/App.tsx)、[Header](../../app/src/App/__internal__/Header/Header.tsx) 和 [useReview](../../app/src/review/useReview.ts) 管理工作台导航和任务状态。`useReview` 保存选中的子页 `datasetSection`，导出成功时切换到 `exports` 并传入 `completedExport`。切换工具或顶级页签保留已选面板和表单状态，后台打标完成后继续停留在工具页。
- [server.py](../../webui/server.py)：`/api/tools/scan`、`preview`、`execute`、`cancel` POST 均校验会话 token；`/api/tools/status` 读取后台状态。工具处理期间拒绝删除数据集。
- [dataset.py](../../tools/dataset.py)：扫描普通本地文件、选择范围校验、图片及 TXT 指纹、后台处理和取消。每个服务器同时仅运行一个工具任务，预览 ID 绑定执行。

## 训练估算

- [TrainingPage](../../app/src/Pages/DatasetToolsPage/TrainingPage/TrainingPage.tsx) 从已有数据集选择来源或导出目录，也可输入根目录。普通会话支持浏览目录。路径变化清空扫描结果，修改训练参数直接在前端重算。
- [server.py](../../webui/server.py) 校验会话 token 后将 `POST /api/tools/training-scan` 交给 [tools/dataset.py](../../tools/dataset.py) 的 `scan_training`。只统计一级子目录内直接存放的 PNG、JPG、JPEG、WebP 和 BMP 文件，目录名首段为正整数时按该数重复。根目录图片和无效目录另列，不计入训练。
- `estimate` 按单卡、梯度累积 1、未分桶估算每轮步数，在保存与出图共用间隔的正整数倍中，选总步数最接近目标的轮数，确保末轮同步出图。仅估算，不启动训练或出图。
- 扫描验证入口见 [tests/test_datasets.py](../../tests/test_datasets.py) 的 training_scan 用例。

### 角色触发词与检查点例图提示词

- [TriggerPanel](../../app/src/Pages/DatasetToolsPage/TrainingPage/__internal__/TriggerPanel/TriggerPanel.tsx) 与训练轮数共用训练集选择器。按出现图片数查看和搜索标签，选择标准参考图后生成或手填描述，再分析外貌、服装和装饰，编辑并复制例图提示词。换图清空描述和结果，修改描述清空结果。
- [tools/training_tags.py](../../tools/training_tags.py) 的 `collect_tags` 优先使用已导入数据集当前有效的已接受工作样本。直接读目录时，有图片的有效重复子目录优先，否则读根目录。只统计有普通标签的图片，每图每词计一次，不按 repeat 加权。分级仅供图片外发校验。
- [webui/server.py](../../webui/server.py) 提供 `/api/tools/training-tags`、`training-image`、`training-description`、`training-triggers`。[webui/training.py](../../webui/training.py) 绑定登记的数据集、统计版本与参考图索引，调用模型前重新检查文件和授权范围。
- [tools/training_prompts.py](../../tools/training_prompts.py) 复用[标签检查](tag-audit.md)的模型请求、代理与图片预处理。两步可分别选择本地或外部模型，均可直达[通用设置](launcher.md)修改共享参数。服务端在请求时读取当前配置并核对确认的端点与模型，修改模型无需重新读取标签。外发图片须确认 SFW，并检查仅本地标记、分级及已保存的筛选条件。第二步仅发送参考描述、参考标签、有效图片数和全部普通标签频次，外发文字单独确认。结果限定在数据集标签中，去重并过滤常见非角色标签，不改写工作 TXT。
- 验证入口见 [tests/test_training_tags.py](../../tests/test_training_tags.py) 和 [tests/test_training_prompts.py](../../tests/test_training_prompts.py)，使用合成图片与模拟请求。

## 批量处理规则

- **短边缩放**：默认目标 1280，可设置 1–16384；短边达到目标才按比例用 LANCZOS 缩小，尺寸取整数，小图及无需改变尺寸的图片按原字节复制，不执行模型超分。
- **水平镜像**：校正 EXIF 方向后水平翻转另存；TXT 原样复制，不自动交换方向标签。
- **去重**：沿用旧 deduplicate 的 OpenCV 灰度 8×8 平均哈希、距离阈值默认 10、按首图贪心分组，每组保留字节数最大文件。按相对路径排序使结果稳定；阈值可设 0–64，0 也只表示哈希一致。预览列出每组保留项和重复项。分离保存时输出到 `kept/` 与 `duplicates/`；只导出去重结果时跳过重复项。原始图片不会被移动或删除。
- **输出**：所有工具只处理所选图片，保留相对目录和原文件名，同名 TXT（扩展名不区分大小写）一起复制；多个同名 TXT 会报错。输出必须是不存在的新目录，且不与输入重叠，不覆盖现有结果。导出目录可随后作为自定义输入或从首页导入。
- **预览**：显示尺寸变化、输出相对路径及去重分组；修改参数、输入选项或图片选择后必须重做预览。执行前核对全部图片与已有 TXT 的指纹，变化则拒绝执行。拒绝路径越界、符号链接、目录联接及多帧图片。
- **中断**：预览与执行在后台线程运行，支持取消。失败/取消时原图不变，已另存的文件保留，页面显示错误和输出目录；重试应选新目录。状态和预览保存在服务器内存中，重启后需重新扫描预览。

旧独立脚本入口已移除。工具页使用包内实现，所有处理均经显式范围选择、预览和另存流程。

验证入口：现有 Python 测试、前端构建，以及合成数据的 HTTP 检查。
