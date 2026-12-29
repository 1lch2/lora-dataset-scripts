---
section_aliases:
  上传单图与处理限制: [gpt-image-2, 无法开始降噪]
  刷新超分模型与提交任务: [/api/denoise/models, /api/denoise/start, 请求中断]
  预缩放与 L0 去噪: [鱼鳞, 伪影, FFT, BOX, Alpha, 原生倍率]
  分割对比与 PNG 下载: [降噪结果已过期, ImageCompare]
---

# 去除GPT水印（实验性）

[返回功能导航](../feature-map.yaml)

[数据集工具](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx)中的“去除GPT水印（实验性）”针对 gpt-image-2 图像噪点提供单图处理。独立分析会话禁用此页签。普通工作台切换工具时保留图片和参数。批量与双模型融合见[图像降噪](scunet-denoise.md)。

## 上传单图与处理限制

[DenoisePage](../../app/src/Pages/DatasetToolsPage/DenoisePage/DenoisePage.tsx) 支持点击或拖入图片，通过 [useImageSelection](../../app/src/Pages/DatasetToolsPage/useImageSelection.ts) 校验 PNG、JPEG、WebP 和 20 MiB 文件上限。超过 400 万像素或单边 8192 像素时，允许预览和替换，禁用开始按钮。读取与格式错误在上传区显示。

## 刷新超分模型与提交任务

[api.ts](../../app/src/Pages/DatasetToolsPage/DenoisePage/api.ts) 携带会话令牌，分别通过 `POST /api/denoise/models` 刷新模型、`POST /api/denoise/start` 提交单图。[server.py](../../webui/server.py) 的 `start_denoise` 对两者执行任务互斥，`process_denoise` 均可[按需启动 Forge](launcher.md#forge-按需启动与等待超时)。[常规图像降噪的模型列表](scunet-denoise.md#降噪设置与模型列表)直接查询已运行的 Forge。

[DenoisePage](../../app/src/Pages/DatasetToolsPage/DenoisePage/DenoisePage.tsx) 在页面激活时轮询 `GET /api/denoise/status`，展示阶段和错误。[useReview](../../app/src/review/useReview.ts) 跳过 `denoise`、`denoise_models` 与 `scunet` 的通用完成反馈。请求中断后后台可能继续执行，页面会重新查询状态，服务没有取消接口。

## 预缩放与 L0 去噪

[denoise.py](../../tools/denoise.py) 处理 EXIF 转向、分离 Alpha，按预设或自选比例用 BOX 缩小。根据 `/sdapi/v1/upscalers` 检查所选模型，拒绝 HTTP(S) 的 `model_path`、无效原生倍率及预计超过 3600 万像素的结果。[ForgeClient.upscale](../../core/dataset_pipeline/forge.py) 传入单模型和原生倍率，关闭辅助混合并限制返回像素数。按实际返回图用 LANCZOS 恢复原尺寸，最后恢复透明通道并编码 PNG。

开启 L0 时，`l0_smooth` 在 CPU 上对 RGB 联合梯度做阈值处理，迭代复用输入 FFT 和差分频谱。改编来源见 [gpt-anime-denoise/denoise.py](https://github.com/CXP-2024/gpt-anime-denoise/blob/main/denoise.py) 与[上游 MIT 许可](../../third_party/gpt-anime-denoise-LICENSE)。

## 分割对比与 PNG 下载

[ImageCompare](../../app/src/components/ImageCompare/ImageCompare.tsx) 在同一坐标系叠放原图与结果，支持拖动、键盘调节分割线、单独查看、缩放和滚动。[server.py](../../webui/server.py) 的 `GET /api/denoise/image` 按结果 ID 和图片类型返回内存中的 PNG。开始新图处理或重启服务后旧结果失效，刷新模型保留结果。下载使用浏览器保存位置，不写入数据集。

## 验证入口

[test_denoise.py](../../tests/test_denoise.py) 覆盖 L0 去噪与边缘保留、透明度、输出尺寸、资源上限、拒绝下载模型及本地模拟 Forge HTTP 的成功与失败路径。真实模型效果需另行评估。
