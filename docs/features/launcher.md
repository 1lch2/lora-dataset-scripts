# BAT 与 Forge 启动链

[返回功能导航](../feature-map.yaml)

2026-12-17 核对了两种模式的安装、启动、静态资源托管与端口复用。按需启动 Forge 的主链路于 2026-10-29 核对。

## 安装和启动

- [install-deps.bat](../../install-deps.bat) 通过 uv 创建或复用 Python 3.10 环境 `.venv-preprocess`，通过清华 PyPI 镜像安装 [requirements-preprocess.txt](../../requirements-preprocess.txt)。不要求预装系统 Python，不自动删除旧环境，也不安装 Forge、插件或模型权重。
- [install-dev-deps.bat](../../install-dev-deps.bat) 将 `--dev` 传给同一安装脚本。开发模式先检查 Node.js 22.12+ 和 npm，装好 Python 依赖后执行 `npm ci --prefix app`。

1. [start-webui.bat](../../start-webui.bat) 切换到仓库根目录，用 `.venv-preprocess` 执行 `python -m webui` 并透传参数。[start-dev-webui.bat](../../start-dev-webui.bat) 额外传入 `--dev`。[webui/__main__.py](../../webui/__main__.py) 调用启动器，Forge 独立子窗口也使用同一模块入口。
2. [launcher.py](../../webui/launcher.py) 从内置默认值与 `.local/webui.json` 加载设置，不再要求根目录 JSON 或硬编码 Forge 目录。以 `serve(None, config=...)` 启动空白审核会话，不扫描默认目录或加载默认 manifest；通过 `/api/session` 的 `manualWorkflow`、`settingsEnabled` 与本项目 `settingsPath` 核对服务复用。Forge API 复用、占用端口等待、独立终端与原参数读取保留，但延迟到模型操作需要时执行。
3. [server.py](../../webui/server.py) 的 `make_server` 在同一端口提供 API、图片、`/` 对应的 `app/dist/index.html` 和 `/assets/` 下的构建资源。`model_setup` 由工作图放大、打标、图像降噪和实验性去水印按需调用，导入与识别不启动 Forge。
4. 新建和复用 API 都通过 [frontend.py](../../webui/frontend.py) 的 `start_frontend` 打开页面。普通模式检查构建入口和资源目录后使用 Python 地址。开发模式在 `app/` 执行 `npm run dev`，通过 `REVIEW_API_URL` 配置 [Vite 代理](../../app/vite.config.ts)，确认会话和 Vite 客户端可用后打开开发地址。
5. 退出时只停止本次创建的 Vite 进程树和 Python 服务，保留独立 Forge 和复用的服务。

Python 默认端口为 8765，可用 `--port` 修改。仅开发模式使用 Vite 端口，默认为 5173，可用 `--frontend-port` 修改。两种模式均支持 `--no-browser`。升级前不支持 `manualWorkflow` 的审核进程需关闭或使用新端口。页面选择与后台同步见[审核专题](review-app.md)。

已有验证：[test_launcher.py](../../tests/test_launcher.py)。安装与启动命令见 [README](../../README.md)，配置和排错见[预处理说明](../../PREPROCESS.md)。

## 网页配置

2026-12-12 核对了系统设置与数据集配置的边界。`load_settings` 在启动时读取可选的 `.local/webui.json`，`save_settings` 仅持久化 `EDITABLE` 字段。前端通过 `/api/settings` 读写。Forge、超分、裁框、默认清理列表及兼容旧打标流程的 `tag_threshold` 随运行参数传入。数据集的 `drop_tags_override` 优先于默认清理列表。旧文件的 `copyright` 在加载时忽略，下次保存系统设置时移除。[作品名](review-app.md)属于数据集，排除在 `RUNTIME_KEYS` 之外。

下方 Settings 与 settings.py 通过 `/api/settings` 读取和保存 `llm_proxy_enabled`、`llm_proxy_url`。server.py 将代理和处理模板分开，只为[标签检查](tag-audit.md)的外部请求传入启用的代理地址。该设置不随数据集导入或运行参数保存。

- [settings.py](../../webui/settings.py)：设置白名单、类型和数值验证、原子保存；检查 Forge 根目录与已启用的 `1lch2/stable-diffusion-webui-wd14-tagger` Git origin，固定 EVA02-Large v3 模型和项目内置 CSV。不会安装插件或移动模型。
- [Settings](../../app/src/App/__internal__/Settings/Settings.tsx)：顶部设置弹窗，首次未配置时自动显示；提供 Forge 目录和可选的外部 LLM 本机代理，处理参数放在折叠区。使用 TanStack Query 获取和保存设置。
- [server.py](../../webui/server.py)：`GET/POST /api/settings`，写入受本地 Host、会话 token 与任务互斥保护；读取运行时覆盖处理参数，保留数据集路径与身份。独立分析和未启用设置的入口不显示设置控件。
- [core.py](../../core/dataset_pipeline/core.py)：`Run.load(config_overrides=...)` 在创建模型客户端前应用当前配置；词表使用内置资源。
- [词表来源](../../data/tags/README.md)：固定 revision、文件用途与 SHA-256。

独立[打标页](tagging.md)按任务明确选择 WD、PixAI 或混合模型；设置中的固定 WD 模型及 CSV 仍供历史流程和标签整理使用，不限制新打标页选择。PixAI 的 meta 类别资源与当前插件 HTTP 过滤限制见该专题。
