# LoRA 数据集工作台

面向 Stable Diffusion LoRA 训练素材的本地桌面 WebUI。从素材导入、按需超分、主体识别与裁切审核，到多模型打标、视觉模型标签检查、批量编辑与训练集导出，全流程均在浏览器内完成；同时内置批量图片处理、离线数据集分析、图像降噪与 LoRA 文件整理等独立工具。所有处理均保留原始输入素材不被修改。

## 核心功能

### 主工作流（数据集流水线）

- **数据集管理**：支持导入任意本地目录或子目录，区分**完整打标（`prepared`）**与**待处理（`manual`）**两种模式，并可自定义是否递归扫描子目录。运行记录保存在 `runs/`，导出结果位于 `dataset-ready/`；打开或刷新数据集时仅增量同步文件变化，不覆盖已编辑的工作标签，管理删除仅清理工作与导出目录。
- **超分、主体识别与裁切审核**：待处理数据集支持按总像素阈值批量超分（低于 `1024² × 80%` 默认 1.5×）或单图调倍率；通过本地人物、头部与 DWPose 关键点检测自动生成头部、腰上、膝上、眼至小腿、下半身五类裁框候选，也可手动新建、调整或使用“裁切主体”替换底图（支持恢复至首次裁切前的原图）。
- **独立打标与阈值合并**：通过 Forge 调用 WD EVA02 Large v3、PixAI v1.0 或双模型混合推理。基于保存的完整置信度证据实时预览阈值合并结果（支持独立阈值与双模型共同支持阈值），查看单图标签色阶，确认后写入工作标签；完整打标数据集支持从源 TXT 重新恢复。
- **标签编辑与训练集导出**：提供多条件标签筛选（包含/排除、AND/OR、正则、频率排序）、手工图片过滤快照、单图编辑、批量前置/追加/替换/删除预览及全集一键去重。导出时结合内置 `data/tags/` 词表自动清理角色标签并整理 `角色名 (作品名)` 前缀，未替换底图的完整图直接复制原文件字节，不回写源目录。
- **标签检查**：接入本地 OpenAI Chat Completions 兼容视觉模型，对已接受样本执行**错标检查**（人数/构图冲突与禁用标签规则）、**漏标补充**（基于参考图与自定义特征描述）以及**换装检查**（双图逐部位对比，建议补充 `alternate costume`）。标准服装描述支持单独配置独立接口（内置 DeepSeek 预设），检查设置页同时提供卸载 Forge 生图 checkpoint 以释放显存。所有建议均需人工确认后按批次应用，并支持安全撤销。

### 独立工具

- **批量处理**：支持对任意本地目录预览并执行短边缩放（LANCZOS）、EXIF 校正水平镜像及基于 8×8 平均哈希的图片去重，处理结果另存至独立输出目录并保留同名 TXT。
- **数据集分析**：完全离线运行，不依赖已导入数据集或 Forge。统计亮度、色彩、对比度、尺寸、精确/近似重复、标签分布及可选 DWPose 人物姿势覆盖率，支持导出 JSON/CSV 报告及在浏览器中加载历史报告进行均值对比（可通过 `?analysis` 参数直接进入独立分析会话）。
- **图像降噪与降噪设置**：调用 Forge 1× 超分接口，默认使用 ScuNET，可选双模型 YCbCr 亮度/色度融合（默认 `1x_Manhwa_Null` + ScuNET）或单模型“保留排线（实验性）”模式；支持单图分割对比下载与目录批量另存（目录以 `/**` 或 `\**` 结尾时递归处理）。
- **去除 GPT 水印（实验性）**：通过 BOX 预缩小、Forge 原生倍率超分、LANCZOS 还原及可选 CPU L0 梯度平滑削弱 `gpt-image-2` 系列图片的水印噪点，支持单图对比与 PNG 下载（上限 20 MiB、400 万像素）。
- **LoRA 文件工具**：扫描 `output/` 或指定目录的顶层 `.safetensors` 文件，按前缀分组连续编号重命名，并生成可直接复制的 `<lora:名称:1>` 对比提示词。

## 环境准备

运行环境需要 **uv**、**Node.js 22.12+** 和 **npm**。Python 3.10 由 uv 自动下载并隔离在项目目录的 `.venv-preprocess` 中，无需单独安装系统 Python 3.10，也不要将本项目依赖装入 Forge 的 Python 环境。

首次使用在仓库根目录双击 [install-deps.bat](install-deps.bat) 或执行：

```powershell
.\install-deps.bat

```

脚本会检查工具链（缺少 uv 可通过 `winget install --id=astral-sh.uv -e` 安装，详见 [uv 官方文档](https://docs.astral.sh/uv/getting-started/installation/)），随后创建或复用 `.venv-preprocess`，按 [requirements-preprocess.txt](https://www.google.com/search?q=requirements-preprocess.txt) 安装 Python 依赖，并执行 `npm ci --prefix app` 安装前端依赖。

安装脚本不包含 Forge、插件或模型权重：超分、打标与降噪需要预先准备好本地 SD WebUI Forge 及 [1lch2/stable-diffusion-webui-wd14-tagger](https://github.com/1lch2/stable-diffusion-webui-wd14-tagger) 插件（当前插件来源校验要求本机 Git 可用且 origin 指向该仓库）；首次主体检测和离线姿势分析需具备对应模型缓存或下载条件，细节见 [处理与审核说明](https://www.google.com/search?q=PREPROCESS.md) 与 [数据集分析说明](ANALYSIS.md)。

## 启动与配置

在仓库根目录双击 [start-webui.bat](https://www.google.com/search?q=start-webui.bat) 或执行：

```powershell
.\start-webui.bat

```

默认前端地址为 `http://127.0.0.1:5173`，Python API 地址为 `127.0.0.1:8765`。启动后进入空白主页，不会自动加载数据集或启动 Forge。如需自定义端口或禁止自动打开浏览器，可透传参数：

```powershell
.\start-webui.bat --port 8870 --frontend-port 5178 --no-browser

```

首次使用请点击顶部**设置**填写本机 Forge 根目录，以及放大模型、混合比例、裁框面积/去重阈值、作品名和默认移除标签等参数；配置会自动保存至 `.local/webui.json`。Forge 仅在实际触发超分、打标或降噪任务时按需连接——若已有运行中的 API 会直接复用，否则按 `webui-user.bat` 参数在独立终端中自动拉起。

## 典型工作流

1. **导入素材**：在主页选择本地目录与导入模式（完整打标默认递归扫描，待处理默认仅扫描当前目录，均可手动切换），可选填写角色名，或直接打开已有数据集继续工作。
2. **裁切审核**（待处理素材）：在裁切页执行按尺寸超分与批量主体识别，人工接受、微调或删除候选裁框；必要时通过“裁切主体”重设完整底图。
3. **打标与筛选**：进入打标页运行单模型或混合打标，调节独立与共同支持阈值实时预览过滤效果，确认后写入工作标签。
4. **标签检查与编辑**：在标签检查页利用本地视觉模型排查错标、漏标与换装并按批次应用；在标签编辑页完成精细筛选、批量修改与去重。
5. **导出训练集**：确认所有待审裁框与标签无误后执行导出，生成可直接用于训练的图片与同名 TXT 至 `dataset-ready/<数据集标识>/`。

## 项目结构

```text
install-deps.bat             Python 与前端依赖一键安装脚本
requirements-preprocess.txt  Python 运行依赖清单
start-webui.bat              WebUI 启动入口（调用 python -m webui）
app/src/                     React 19 + TypeScript + Vite 7 + TanStack Query + Tailwind CSS 4 / CSS Modules 前端
webui/                       启动编排、本地 HTTP 服务、配置持久化、任务调度与 Vite 代理管理
core/dataset_pipeline/       数据集导入同步、超分/检测/裁切、打标、标签检查与训练集导出
tools/
  ├── analysis/              离线数据集统计、对比报告与独立分析 worker
  ├── lora/                  LoRA safetensors 分组重命名与提示词生成
  ├── dataset.py             独立批量缩放、镜像与去重处理
  ├── scunet.py              Forge 1× 图像降噪与批量另存
  ├── scunet_texture.py      双模型 YCbCr 融合与排线保留算法
  └── denoise.py             实验性去除 GPT 水印（预缩放 + 超分 + L0 平滑）
data/tags/                   内置 WD 角色词表与 PixAI meta 类别表
.local/webui.json            网页保存的本机配置（不提交 Git）
runs/                        各数据集工作记录（manifest、工作图、检查历史等）
dataset-ready/               最终导出的训练集目录
tests/                       Python 单元测试
docs/                        专题实现文档与功能索引

```

整体架构上，前端仅面向桌面端，通过同源 `/api` 与 `/image` 接口与本地 Python 服务通信；`webui/` 负责编排并调用 `core/dataset_pipeline/` 和 `tools/`，底层流水线与工具模块不反向依赖 WebUI。

## 开发与测试

```powershell
# 前端构建（产物输出至 app/dist/）
npm run build --prefix app

# 运行 Python 单元测试
.\.venv-preprocess\Scripts\python.exe -m unittest discover -s tests

```

如需单独启动前端开发服务器（`npm run dev --prefix app`），需先运行 Python API；Vite 默认将 `/api` 与 `/image` 代理至 `127.0.0.1:8765`，可通过环境变量 `REVIEW_API_URL` 覆盖。
