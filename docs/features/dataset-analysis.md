---
section_aliases:
  打开数据集分析与选择目录: [analysisOnly, "?analysis", 包含子目录, /api/analysis/start]
  人物与姿势模型的离线运行: [HF_HOME, DWPose, worker, 模型缓存]
  亮度、重复图、姿势采样和标签统计: [analyze_directory, pair_limit, dHash, 近似图片, 同名 TXT]
  分析失败、取消与进度重连: [AnalysisJob, worker.log, 本地诊断日志, /api/analysis/status, /api/analysis/cancel]
  查看报告、下载 JSON 和 CSV、载入对照: [csv_report, /api/analysis/report, /api/analysis/csv, 逐图筛选, 对照报告]
---

# 本地数据集分析

[返回功能导航](../feature-map.yaml)

覆盖分析表单、独立离线进程、统计与报告。指标定义和使用步骤见[分析使用说明](../../ANALYSIS.md)。

## 打开数据集分析与选择目录

从“数据集 → 数据集分析”打开 [AnalysisPage](../../app/src/Pages/DatasetToolsPage/AnalysisPage/AnalysisPage.tsx)。[App](../../app/src/App/App.tsx) 读取 `?analysis` 决定初始页面，独立分析会话由 `/api/session` 的 `analysisOnly` 标明。其他工具的可用性见[数据集导航](dataset-tools.md)。

[useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts) 将本地目录、是否包含子目录、可选的人物姿势和标签统计、相似度参数交给 [server.py](../../webui/server.py) 的 `POST /api/analysis/start`。任务启动后清除前端旧报告并重置页码。

## 人物与姿势模型的离线运行

勾选“人物与姿势”时，[useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts) 在启动前通过 [useDetectionModels](../../app/src/review/useDetectionModels.ts) 检查指定缓存中的人物和 DWPose 模型，缺失时走[模型下载确认](launcher.md)。未通过检查时不提交分析任务。

[AnalysisJob.start](../../tools/analysis/job.py) 按表单目录、环境变量 `HF_HOME`、服务默认缓存的顺序选择模型缓存。服务使用当前 Python 执行 `-m tools.analysis.worker`。[worker.py](../../tools/analysis/worker.py) 从标准输入读 JSON 任务，通过 [offline_mode](../../tools/analysis/analysis.py) 启用离线模式并阻断 Python socket 连接。实际推理失败时停止后续姿势检测，在报告中记录警告并保留其他统计。

## 亮度、重复图、姿势采样和标签统计

[analyze_directory](../../tools/analysis/analysis.py) 为成功读取的图片统计尺寸、亮度、像素分布和文件指纹，读取失败逐图记录。启用同名 TXT 时，按包含该标签的图片数计数，读取失败或文件过大时标记该图。

完全重复按文件摘要统计。`pair_limit` 仅限制近似图片和姿势两两比较的样本数，按相对路径排序后等间隔抽样。近似图片结合 dHash 距离、对比度和亮度差判断。[Similarity](../../app/src/Pages/DatasetToolsPage/AnalysisPage/__internal__/Similarity/Similarity.tsx) 展示比较结果。需要另存图片时使用[批量去重](dataset-tools.md#批量去重与保留图片)。

## 分析失败、取消与进度重连

[AnalysisJob](../../tools/analysis/job.py) 每个服务同时只允许一个分析进程。`status` 从临时目录读取进度，进程正常退出且生成 `report.json` 才算完成。进程失败时 `failure_message` 根据诊断文件或日志给出阶段、退出码及错误线索。[useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts) 展示错误和可用的本地 `worker.log` 路径。启动下一次有效任务或关闭服务会清理临时目录。

[服务端](../../webui/server.py) 的 `/api/analysis/cancel` 会终止仍在运行的子进程。页面首次打开后通过 `/api/analysis/status` 轮询，切换页签不取消任务。状态或报告请求出错时显示重连提示并重试。

## 查看报告、下载 JSON 和 CSV、载入对照

[useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts) 在任务完成后请求 `/api/analysis/report`，支持逐图筛选、排序和分页。JSON 保存完整报告。[server.py](../../webui/server.py) 的 `/api/analysis/csv` 按需调用 [csv_report](../../tools/analysis/analysis.py)，导出全部成功记录并转义可能触发表格公式的文本。

对照 JSON 在浏览器校验版本、摘要和文件大小。[Metrics](../../app/src/Pages/DatasetToolsPage/AnalysisPage/__internal__/Metrics/Metrics.tsx) 显示指标对照，[Histogram](../../app/src/Pages/DatasetToolsPage/AnalysisPage/__internal__/Histogram/Histogram.tsx) 展示分布。两份报告设置不同时，[AnalysisPage](../../app/src/Pages/DatasetToolsPage/AnalysisPage/AnalysisPage.tsx) 提醒相似对数不能直接比较。

[test_analysis.py](../../tests/test_analysis.py) 覆盖合成图片统计、姿势失败隔离、离线进程和报告接口。真实姿势模型推理需另行验证。
