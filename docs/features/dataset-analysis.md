# 本地数据集分析

[返回功能导航](../feature-map.yaml)

核对日期为 2026-12-06。覆盖前端表单、后台任务、报告展示及内部工作进程。指标和采样规则见[分析使用说明](../../ANALYSIS.md)。

- [AnalysisPage](../../app/src/Pages/DatasetToolsPage/AnalysisPage/AnalysisPage.tsx) 从“数据集工具 → 数据集分析”打开，图片目录同行可勾选“包含子目录”。提供分析表单、报告操作和逐图筛选分页。普通 WebUI 地址加 `?analysis` 只切换初始页面，服务器会话能力仍由 `/api/session` 的 `analysisOnly` 决定。图表和结果展示在页面的 `__internal__/` 中拆为 Histogram、Metrics、Similarity。
- [useAnalysis](../../app/src/Pages/DatasetToolsPage/AnalysisPage/useAnalysis.ts)：TanStack Query 轮询、任务 mutation、JSON/CSV 下载及本地对照报告。
- [server.py](../../webui/server.py)：`/api/analysis/*` 路由与会话校验。
- [job.py](../../tools/analysis/job.py)：启动、取消分析子进程；从仓库根目录执行 `python -m tools.analysis.worker`，不依赖 `PYTHONPATH=core`。
- [analysis.py](../../tools/analysis/analysis.py) 计算像素与尺寸分布、文件指纹、近似图及可选姿势相似度。当姿势模型不可用时保留基础统计。worker 启用离线模式并阻断 Python socket 连接。
- [worker.py](../../tools/analysis/worker.py)：仅供 `AnalysisJob` 启动的离线子进程，从标准输入读取后台生成的 JSON 任务；不提供用户 CLI 参数。报告与进度写到任务临时目录，由 WebUI 提供下载。

已有验证：[test_analysis.py](../../tests/test_analysis.py)。使用说明：[ANALYSIS.md](../../ANALYSIS.md)。
