# Danbooru 历史词表

四份 CSV 来自 [HDiffusion/historical-danbooru-tag-counts 的固定版本](https://huggingface.co/datasets/HDiffusion/historical-danbooru-tag-counts/tree/737b80243abcc834acbccb87afee6723b0acfea7)，上游标注的许可为 [Apache-2.0](LICENSE)。每份文件对应一个日期，运行时无需联网。

| 文件 | 正式标签数 | 上游原文件 SHA-256（CRLF 换行） |
| --- | ---: | --- |
| [danbooru-2026-01-05.csv](danbooru-2026-01-05.csv) | 110,081 | `533acfbb3d611013f46425b0357fb6c7f721db540f91582623a24745ece1f042` |
| [danbooru-2026-04-30.csv](danbooru-2026-04-30.csv) | 116,466 | `52ae5c566092a154ccb964e1e65212ce4b43c40e084449431b28b5866ed69333` |
| [danbooru-2026-08-23.csv](danbooru-2026-08-23.csv) | 123,445 | `c27c5745eda5faf24b9bbba65a94f10227a9f01c073fdc560084bf0b0b64145c` |
| [danbooru-2026-12-16.csv](danbooru-2026-12-16.csv) | 130,021 | `f6187371f1c01912f4ea1c07eaa6e9384b95adb7485192e6b2ab1b6caf09a9e0` |

文件为 UTF-8，无表头，四列依次为正式标签、分类、帖子数、别名列表。别名只用于查找对应的正式标签。同一个别名可以对应多个正式标签，正式名称也可能随日期变化。

引入新版本时，核对来源与校验值，检查四列格式及正式标签唯一性，去掉帖子数低于 30 的行。本次四份词表的最低帖子数均为 50，保留了上游全部记录。
