# 项目协作说明

## 项目基本信息

本项目是用于 Stable Diffusion LoRA 训练素材的本地 WebUI，包含图片处理、人工裁切审核、标签编辑与导出、数据集清洗，以及 LoRA 文件工具；不提供旧版数据集处理 CLI。

- 前端：React 19、TypeScript、Vite 7、TanStack Query、Tailwind CSS 4 与 CSS Modules，源码位于 `app/src/`。
- 后端：Python 3.10；`dataset_pipeline/` 仅放数据集处理流水线，`webui/` 管理启动、HTTP 服务与设置，`tools/` 放数据集清洗、降噪、批量图片工具与 LoRA 文件工具。
- 模型调用：人物/头部检测与姿势估计由本地模型完成，超分、WD 与 PixAI 打标通过 Forge API 完成。视觉标签检查默认使用本机服务，可选外部模型。数据集清洗使用本机 SSCD CPU ONNX，无需 Forge。
- 运行方式：Windows 下使用 `start-webui.bat` 由 Python 提供编译后的前端和 API，开发时用 `start-dev-webui.bat` 启动 Vite 热更新。两种模式均按需启动 Forge。脚本和开发命令从仓库根目录执行。
- Python 包从仓库根目录导入。启动入口为 `python -m webui`，SAM 3 独立进程为 `python -m dataset_pipeline.sam_worker`。流水线不反向依赖 WebUI 或独立工具。

## 功能导航

- 用户提到 `feature-map` 或“功能导航”时，以及查找、解释、审查或修改项目功能前，使用项目级 [feature-map skill](.agents/skills/feature-map-v2/SKILL.md)。联合检索[总索引](docs/feature-map.yaml)与[专题文档](docs/features/)的标题和章节别名，按需阅读命中章节，再从实际入口核对当前源码。未命中时继续查正文和源码。
- 新增、变更、删除功能或重构影响导航时，在同一次任务中同步受影响的索引和专题。只读问答、定位与审查发现缺漏时报告依据，不修改文件。不为补齐导航扩大当前任务范围。

## 代码规范

修改前端代码前，必须读取并遵守 [React + TypeScript 代码规范](docs/frontend-code-standards.md)。该文档保留组件、类型、样式、命名、注释、状态管理与单元测试约束；Python 部分不适用此前端规范。

## 前端设计

- WebUI 只以 **1920 × 1080 像素的桌面浏览器视口**为布局设计和验收目标。无需适配或验证其他分辨率，包括其他 16:9 尺寸。沿用弹性布局和容器内滚动，保留通用可访问性支持，不新增窄屏、触控、移动端或平板端专用布局与交互。本规定优先于设计 skill 中的多尺寸适配和验证建议。
- 新建页面、优化视觉或评审界面设计时，按适用条件使用项目级 [frontend-design skill](.agents/skills/frontend-design/SKILL.md)。来源：[1lch2/personal-productivity-skills](https://github.com/1lch2/personal-productivity-skills/tree/master/frontend-design)。
- 设计建议须遵守本项目的 React + TypeScript 代码规范，沿用现有组件结构、CSS Modules 与主题 token；skill 中的单文件 HTML、内联样式和原生事件委托建议不替代现有 React 实现方式。局部调整保持任务范围，严格遵守既有设计系统的任务按该 skill 的不适用条件处理。

## 开发与验证

前端依赖与常用命令：

```powershell
npm install --prefix app
npm run dev --prefix app
npm run build --prefix app
npm run format --prefix app
```

Node.js 要求 22.12.0 或更新版本。单独运行 Vite 时，需要已启动 Python API；默认代理 `http://127.0.0.1:8765`，可通过 `REVIEW_API_URL` 调整。构建产物位于 `app/dist/`。

普通模式从 `app/dist/` 加载前端，与 API 共用端口 8765，开发模式另用 Vite 端口 5173。两种模式均接受 `--port`，仅开发模式接受 `--frontend-port`。数据集清洗从同一工作台进入。

Python 预处理使用独立的 `.venv-preprocess` 环境，不与 Forge 环境或基础脚本依赖混装。普通模式运行 [install-deps.bat](install-deps.bat)，由 uv 管理 Python 3.10，通过 uv pip 按 [requirements-preprocess.txt](requirements-preprocess.txt) 安装 Python 依赖。源码开发运行 [install-dev-deps.bat](install-dev-deps.bat)，同时通过 npm ci 安装前端依赖。环境准备详见 [PREPROCESS.md](PREPROCESS.md)。

需要运行现有 Python 测试时，从仓库根目录执行：

```powershell
.\.venv-preprocess\Scripts\python.exe -m unittest discover -s tests
```

涉及界面布局的开发完成后，仅在 1920 × 1080 视口检查受影响的页面和交互状态。确认内容无遮挡、控件可操作、无意外溢出或截断、预期滚动区域可用，即通过布局验收。无需切换其他分辨率重复检查或截图。功能、构建和数据保护验证仍按改动范围执行。

纯文档修改检查相对链接与 `git diff --check` 即可，无需启动 WebUI。修改功能导航时，使用装有 PyYAML 和 markdown-it-py 的 Python 3.10+ 执行 `python -B .agents/skills/feature-map-v2/scripts/check-feature-map.py`，并复查受影响的检索词与源码路径。验证结论应区分文档检查、构建、现有测试和真实模型运行。

测试仅围绕核心用户流程、关键算法结果和数据保护约束；优先检查实际文件与操作结果，不为固定常量、内部调用顺序、缓存命中、提示文案或显而易见的赋值增加测试。同一行为已有主流程覆盖时，不再重复铺设细节用例。

## 使用文档

- [README.md](README.md)：项目概览、启动与 WebUI 使用流程。
- [PREPROCESS.md](PREPROCESS.md)：预处理环境、配置、裁切审核、打标与导出。
- [数据集清洗](docs/features/dataset-cleaning.md)说明差分对比、批量推荐、逐组复核、确认另存和原地去重。
