# 本地数据集分析

[返回功能导航](../feature-map.yaml)

核对日期为 2026-12-12。覆盖前端表单、后台任务、报告展示及内部工作进程。指标和采样规则见[分析使用说明](../../ANALYSIS.md)。

- [AnalysisPage](../../app/src/Pages/DatasetToolsPage/AnalysisPage/AnalysisPage.tsx) 从“数据集工具 → 数据集分析”打开，图片目录同行可勾选“包含子目录”。提供分析表单、报告操作和逐图筛选分页。普通 WebUI 地址加 `?analysis` 只切换初始页面，服务器会话能力仍由 `/api/session` 的 `analysisOnly` 决定。图表和结果展示在页面的 `__internal__/` 中拆为 Histogram、Metrics、Similarity。
- [useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts) 在勾选人物与姿势时先按指定缓存目录[检查人物和 DWPose 模型](launcher.md)，用 TanStack Query 启动、取消和轮询任务，管理报告下载与本地 JSON 对照。
- [server.py](../../webui/server.py) 的 `/api/analysis/*` 路由处理任务、状态与下载。`report` 返回完整报告，`csv` 通过 `csv_report` 按需生成逐图记录。
- [job.py](../../tools/analysis/job.py) 的 `AnalysisJob` 选择模型缓存，管理临时目录、子进程和进度。新任务启动前清理上次报告。
- [analysis.py](../../tools/analysis/analysis.py) 的 `analyze_directory` 对全部成功读取的图片计算尺寸、像素分布和文件指纹。`pair_limit` 只限制近似图和姿势的两两比较。姿势模型不可用时保留基础统计。
- [worker.py](../../tools/analysis/worker.py) 由后台以 `python -m tools.analysis.worker` 启动，从标准输入读取 JSON 任务，使用离线模式并阻断 Python socket 连接，向任务目录写入报告和进度。

[test_analysis.py](../../tests/test_analysis.py) 覆盖合成图片统计、姿势失败隔离、离线进程和报告接口。真实姿势推理需另行验证。
