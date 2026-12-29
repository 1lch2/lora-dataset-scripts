---
section_aliases:
  降噪设置与模型列表: [Manhwa Null, /api/scunet/models, 无法读取 Forge 模型]
  单图降噪与 PNG 下载: [/api/scunet/start, 降噪结果已过期]
  文件夹批量降噪与包含子目录: [递归, 批量降噪失败, 输出目录重叠]
  双模型融合与保留排线: [低频校色, 亮度混合, 色度, Forge 超分]
---

# 图像降噪（Forge 1× 与双模型融合）

[返回功能导航](../feature-map.yaml)

[数据集工具](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx)在普通工作台提供“图像降噪”和“降噪设置”，无需导入数据集。独立分析会话禁用这两个页签。使用预缩放和 L0 的单图处理见[去除 GPT 水印](image-denoise.md)。

## 降噪设置与模型列表

[DenoiseSettings](../../app/src/Pages/DatasetToolsPage/ScunetPage/__internal__/DenoiseSettings/DenoiseSettings.tsx) 在设置页激活或手动刷新时请求 `GET /api/scunet/models`。[server.py](../../webui/server.py) 直接查询已运行的 Forge，连接失败时提示检查 API。[model_names](../../tools/scunet.py) 只列出模型位置非空且不以 HTTP(S) 开头的选项。实际处理任务才会触发 [Forge 按需启动](launcher.md#forge-按需启动与等待超时)，随后再次检查模型。

[ScunetPage](../../app/src/Pages/DatasetToolsPage/ScunetPage/ScunetPage.tsx) 在页面状态中保存下一次任务的设置。默认使用单模型 ScuNET，开启融合后默认选择 `1x_Manhwa_Null` 和 `ScuNET`，两者不能同名。设置页提供下载链接和安装目录说明。

## 单图降噪与 PNG 下载

[ScunetPage](../../app/src/Pages/DatasetToolsPage/ScunetPage/ScunetPage.tsx) 通过 [api.ts](../../app/src/Pages/DatasetToolsPage/ScunetPage/api.ts) 提交 `POST /api/scunet/start`，页面激活时轮询 `GET /api/scunet/status`。[useImageSelection](../../app/src/Pages/DatasetToolsPage/useImageSelection.ts) 接收不超过 20 MiB 的 PNG、JPEG、WebP。超出 3600 万像素或单边 8192 像素时可预览和替换，不能提交。

[server.py](../../webui/server.py) 校验会话和任务互斥，接受新任务时清空上次单图结果。原图与结果暂存在服务内存中，对比和下载通过 `GET /api/scunet/image` 按结果 ID 和图片类型读取，过期 ID 会被拒绝。

## 文件夹批量降噪与包含子目录

[ScunetPage](../../app/src/Pages/DatasetToolsPage/ScunetPage/ScunetPage.tsx) 默认只处理顶层。粘贴以 `/**` 或 `\**` 结尾的输入目录时自动勾选“包含子目录”，提交时按勾选状态生成后缀。[scunet.py](../../tools/scunet.py) 的 `batch_directories` 据此决定递归范围，拒绝输入和输出目录相同或互相包含。

[process_scunet](../../webui/server.py) 遇到单张读取、处理或保存的 `OSError`、`ValueError` 时记录失败并继续。任一错误都会使任务最终显示失败，已保存的文件保留，可按页面的保存数量和失败列表核对。`save_batch_image` 在输出目录保留相对路径，以 `_denoised` 或 `_denoised_fused` 结尾另存 PNG，同名时自动编号。

## 双模型融合与保留排线

[scunet_texture.py](../../tools/scunet_texture.py) 的 `fuse_denoised_images` 将两个模型的亮度和色度组合，再以原图差异的低频部分校色。单模型“保留排线”使用 `blend_denoised_chroma`，按原图与模型各 50% 混合亮度并限幅，保留模型色度。两种模式互斥。单图保留排线下载名附加 `_texture`，批量沿用单模型命名。

[scunet_image](../../tools/scunet.py) 复制边缘补齐到 8 的倍数，通过 [ForgeClient.upscale](../../core/dataset_pipeline/forge.py) 对同一输入分别调用所选模型，倍率固定为 1×。返回尺寸须与补齐后的图片一致，裁回原尺寸后恢复透明通道。
