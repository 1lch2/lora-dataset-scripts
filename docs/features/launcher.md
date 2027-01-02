---
section_aliases:
  安装运行依赖与开发依赖: [install-deps.bat, install-dev-deps.bat, uv, venv, Python, Node.js, install-sam3.bat, SAM 3 环境, --gpu, --cpu, onnxruntime-gpu, nvidia-smi]
  启动工作台与复用端口: [start-webui.bat, start-dev-webui.bat, python -m webui, --port, /api/session, 目录结构, 后端分层]
  普通模式与开发模式热更新: [--dev, app/dist, 静态资源, Vite, npm run dev, --frontend-port, 缺少前端编译产物]
  Forge 按需启动与等待超时: [启动失败, 独立终端, ensure_forge, --forge-dir, --api]
  通用设置与数据集配置: [设置弹窗, 侧边栏, .local/webui.json, RUNTIME_KEYS, /api/settings, CSV, tagger, 1lch2]
  共享模型与网络代理: [本地模型, 外部模型, model_settings, 本机代理, LLM 代理, llm_proxy_url, API Key]
  按需下载检测模型: [模型来源说明, ModelDownloadDialog, detection-models, 下载失败]
---

# 依赖安装、WebUI 启动、Forge 与系统设置

[返回功能导航](../feature-map.yaml)

安装与启动命令见 [README](../../README.md)，环境配置和排错见[预处理说明](../../PREPROCESS.md)。本专题涵盖本机服务、模型下载和设置的生效范围。页面切换与数据集同步见[审核工作台](review-app.md)。

## 安装运行依赖与开发依赖

[install-deps.bat](../../install-deps.bat) 通过 uv 创建或复用 Python 3.10 环境 `.venv-preprocess`，从清华 PyPI 镜像安装[通用依赖](../../requirements-preprocess-common.txt)及一种 ONNX Runtime。没有 `app/dist/index.html` 时提示使用完整程序包或开发模式。Forge、插件与模型权重另行准备。

默认根据 `nvidia-smi -L` 是否列出显卡选择 [GPU 版](../../requirements-preprocess-gpu.txt)或 [CPU 版](../../requirements-preprocess.txt)，可用 `--gpu` 或 `--cpu` 指定。两种包共用文件，切换前需关闭工作台，脚本检查运行库占用并卸载冲突包。GPU 依赖安装失败时尝试安装 CPU 版。安装结束时打印可用的执行提供程序，实际推理设备见[裁切页](crop-processing.md#gpu-推理与-cpu-回退)。

[install-dev-deps.bat](../../install-dev-deps.bat) 向同一脚本传入 `--dev` 和指定的设备参数，额外检查 Node.js 22.12+ 和 npm，安装 Python 依赖后再执行 `npm ci --prefix app`。

可选的 [install-sam3.bat](../../install-sam3.bat) 还需要 Git，在 `.local/sam3-runtime` 使用 Python 3.12 安装 [SAM 3 依赖](../../requirements-sam3.txt)。脚本检查检测器导入、CUDA 和原生 BF16 支持。若已有工作台解释器，还会从该环境启动一次 [SAM 3 子进程](tag-audit.md#sam-3-视觉证据与检测缓存)，检查能否正常退出。检查期间不加载权重，通过后才下载缺少的模型文件。配置和启用见[预处理说明](../../PREPROCESS.md#可选的-sam-3-视觉证据)。

三个安装入口缺少 uv 时均提示安装命令。已有环境不完整或 Python 版本不符时停止，保留原环境并提示重命名后重试。

## 启动工作台与复用端口

[start-webui.bat](../../start-webui.bat) 切到仓库根目录，检查 Python 3.10 虚拟环境，缺失或不可用时提示对应安装步骤。环境可用时直接执行 `python -m webui` 并透传参数，无需 uv。[start-dev-webui.bat](../../start-dev-webui.bat) 额外传入 `--dev`。[webui/__main__.py](../../webui/__main__.py) 调用 [launcher.py](../../webui/launcher.py) 的 `main`。

`launch` 读取本机设置，检查 Python 服务端口（默认 8765）。已占用时通过 `/api/session` 核对手动工作流、设置已启用和设置文件绝对路径。匹配时复用，否则提示更换 `--port`。新服务调用 [server.py](../../webui/server.py) 的 `serve(None, config=...)`，初始不加载数据集。HTTP 路由在 `webui/`，数据集流水线在 `dataset_pipeline/`，数据集清洗和文件工具在 `tools/`。

## 普通模式与开发模式热更新

[frontend.py](../../webui/frontend.py) 的 `start_frontend` 处理新建和复用的服务。两种模式都可用 `--no-browser` 禁止自动打开浏览器。

- 普通模式检查 `app/dist/index.html` 和资源目录，由 [make_server](../../webui/server.py) 在 Python 端口提供页面、`/assets/`、图片和 API。
- 开发模式使用 Vite，默认端口 5173，仅此模式接受 `--frontend-port`。启动时在 `app/` 执行 `npm run dev`，通过 `REVIEW_API_URL` 设置 [Vite 代理](../../app/vite.config.ts)。复用或启动后都要确认代理返回同一会话令牌且 `/@vite/client` 可用。
- 退出时只清理本次创建的 Vite 进程树与 Python 服务，保留独立 Forge 和复用的服务。

## Forge 按需启动与等待超时

[launcher.py](../../webui/launcher.py) 的 `setup` 先校验 Forge 目录和插件，再由 `ensure_forge` 探测 `/sdapi/v1/upscalers`。可用时直接复用。未就绪时，远程或 HTTPS 服务需要手动启动。本机 HTTP 端口已占用时只等待，空闲时在 Windows 独立终端运行 `webui.bat`，沿用可静态读取的启动参数并追加 API 与端口参数。超时检查独立终端日志、`--api` 和端口占用。[test_launcher.py](../../tests/test_launcher.py) 覆盖占用端口与参数传递。

[server.py](../../webui/server.py) 将 `model_setup` 用于[工作图放大和单张倍率调整](crop-processing.md)、[打标](tagging.md)、[图像降噪任务](scunet-denoise.md)、[实验性去水印与模型刷新](image-denoise.md)。导入和主体识别无需启动 Forge。ScuNET 模型列表和[卸载生图模型](tag-audit.md#卸载-forge-生图模型)直接访问现有 API。

## 通用设置与数据集配置

点击顶栏“设置”打开 [Settings](../../app/src/App/__internal__/Settings/Settings.tsx)，可切换 Forge、图片处理、标签整理、模型和代理。未配置 Forge 时不自动弹出。[useReview](../../app/src/review/useReview.ts) 共享设置查询和弹窗入口。保存成功后更新设置缓存并刷新当前数据集。

[settings.py](../../webui/settings.py) 从默认值和可选的 `.local/webui.json` 加载配置，`save_settings` 只原子写入 `EDITABLE` 字段。未配置 Forge 时允许单独保存模型。配置 Forge 后校验根目录及已启用的 `1lch2/stable-diffusion-webui-wd14-tagger` 的 Git origin。验证插件时找不到 Git 会提示安装并重启工作台。固定 EVA02-Large v3 与[内置 CSV](../../data/tags/README.md) 用于历史流程和标签整理，[独立打标](tagging.md)按任务选择模型。

[server.py](../../webui/server.py) 提供 `GET/POST /api/settings`，写入时校验本地 Host、会话令牌和当前工作任务状态。`load_run` 将 `RUNTIME_KEYS` 交给 [Run.load](../../dataset_pipeline/core.py) 覆盖运行参数。数据集的 `drop_tags_override` 优先于默认清理列表。[作品名](review-app.md)随数据集保存，旧系统设置中的作品名在加载时忽略，下次保存时移除。

## 共享模型与网络代理

[ModelSettings](../../app/src/App/__internal__/Settings/__internal__/ModelSettings/ModelSettings.tsx) 管理模型地址、ID、生成参数与模型列表。高级参数步长见 `GENERATION_FIELDS`，`localStep` 仅作用于本地模型。外部 API Key 按端点保存在[当前浏览器](../../app/src/Pages/TagAuditPage/costumeDescriptionKey.ts)，确认删除后随设置保存生效。

[models.ts](../../app/src/review/models.ts) 在 `model_settings` 为空时从数据集或默认值回填。保存后，[标签检查](tag-audit.md)与[角色触发词](dataset-tools.md)共用模型设置，`external: null` 表示关闭外部模型。检查范围、禁用标签与视觉检查开关仍归数据集管理。

[server.py](../../webui/server.py) 将共享模型和代理从数据集导入模板中分离。`llm_proxy_enabled` 开启时，外部模型请求、模型列表、检测模型下载和[图片爬取](danbooru.md)的全部 Danbooru 请求使用已保存的 `llm_proxy_url`。[设置校验](../../webui/settings.py)要求填写带端口的本机 HTTP 代理。

## 按需下载检测模型

[useDetectionModels](../../app/src/review/useDetectionModels.ts) 先请求 `POST /api/detection-models/status`。存在缺项时，[ModelDownloadDialog](../../app/src/App/__internal__/ModelDownloadDialog/ModelDownloadDialog.tsx) 显示来源、下载大小和代理开关。取消会中止原操作，下载失败可在弹窗中重试。

[server.py](../../webui/server.py) 的 `detection_models` 区分[主体识别](crop-processing.md)和[标签检查](tag-audit.md)。检查任务按当前数据集及重试样本判断是否需要本地检测。提交 `POST /api/detection-models/download` 后重新核对缺失范围与代理开关，信息变化时返回新状态供再次确认。[数据集清洗](dataset-cleaning.md)使用独立的 SSCD 下载入口。

[detection_models.py](../../webui/detection_models.py) 从[固定上游版本](../model-sources.md)下载缺失或校验不符的文件，按模型校验 SHA-256 后写入缓存。关闭代理时直连。[test_model_install.py](../../tests/test_model_install.py) 覆盖共享缓存、代理与下载失败时的文件保护。
