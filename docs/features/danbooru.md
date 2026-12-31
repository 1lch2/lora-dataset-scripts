---
section_aliases:
  账号与全局黑名单: [API Key, API token, 凭据持久化, 自动登录, localStorage, 手动同步, blacklisted_tags]
  搜索框自动补全: [远程补全, 官方补全, 本地候选, autocomplete.json, TagAutocomplete]
  联合搜索和预览: [Meta Tag, rating, 联合查询, 清空输入, 清空结果, 缩略图, 动图, 总页数, 原图预览, 单图下载, PreviewDialog]
  原图左侧的标签和帖子信息: [Tag 栏, 标签分组, 标签高亮, 标签计数, tag计数, tag-counts, tags.json, post_count, Information, 上传者, 图片来源]
  提交与手动执行: [指定数量, 手动勾选, 全选本页, 全选所有页, 跨页勾选, 新建子目录, 子目录名, 下载文件名, 去重, 原图, 预计剩余时间]
  网络代理和限速: ["429", RPM, 请求超时, 并发]
---

# Danbooru 图片爬取

[返回功能索引](../feature-map.yaml)

从普通工作台顶栏“图片爬取”进入 [DanbooruPage](../../app/src/Pages/DanbooruPage/DanbooruPage.tsx)。无需加载数据集或启动 Forge。[server.py](../../webui/server.py) 在首次请求时创建工作台共用的 [DanbooruWorkspace](../../webui/danbooru.py)。爬取操作走带审核令牌的 `POST /api/danbooru/` 子路径，已有 GET 词表接口继续提供本地 CSV。

## 账号与全局黑名单

[账号弹窗](../../app/src/Pages/DanbooruPage/__internal__/AccountDialog/AccountDialog.tsx) 支持用户名和只读 API Key 登录。服务端发起 HTTP Basic 认证请求时将用户名中的空格替换为下划线，保留已有下划线。页面显示 `/profile.json` 返回的账号名。正在下载时需先停止任务才能切换账号。

验证成功后，[凭据存储](../../app/src/Pages/DanbooruPage/account.ts) 将用户名、API Key 和账号资料以明文保存到当前浏览器的 `localStorage`。相同协议、主机和端口的工作台恢复登录时不请求站点。退出登录或清除此网站数据会清除凭据，保留黑名单和下载任务。切换浏览器或端口需要重新登录。

补全、搜索、统计、手动同步和执行下载任务时，由浏览器向工作台提交本次需要的凭据。工作台不保存全局登录状态，凭据不写入项目文件或任务记录。已启动的任务使用启动时的账号权限。

只有输入凭据登录或手动同步时，账号黑名单才会覆盖本地规则。恢复登录、浏览、刷新、执行任务和退出都不会重新同步。

黑名单保存在 `.local/danbooru/blacklist.json`，不写回网站。每行一条规则，任意一行命中即隐藏。行内普通条件全部匹配，带 `-` 的条件全部不匹配，存在 `~` 条件时还要至少匹配其中一个。支持分级、状态、上传者 ID、评分和标签数等条件。例如 `cat -rating:g` 隐藏带 cat 的非一般分级帖子。

[前端过滤](../../app/src/Pages/DanbooruPage/blacklist.ts)先处理结果和跨页勾选，再渲染缩略图。后端 [blocked](../../tools/danbooru/client.py) 在预览、加入下载队列、发起媒体请求和落盘前复核。更新黑名单不会删除已保存的文件。

## 搜索框自动补全

仅图片爬取的[搜索面板](../../app/src/Pages/DanbooruPage/__internal__/SearchPanel/SearchPanel.tsx)启用官方补全。[TagAutocomplete](../../app/src/components/TagAutocomplete/TagAutocomplete.tsx) 先用最新内置 CSV 提供候选，停顿 400 毫秒后将光标所在的词交给工作台。工作台通过 `/autocomplete.json` 的 `tag_query` 模式查询，按官方顺序返回最多七项。选择别名时插入正式名称，保留 `-`、`~` 和下划线。支持 `rating:`、`order:` 等元标签，缺少帖子数的候选不显示次数。

同一账号的相同查询在浏览器内存中缓存十分钟。输入变动时跳过过期的待发请求，忽略旧响应。用户已选中候选时保持列表稳定。远程请求失败时保留本地候选，其他页面沿用[本地词表](review-app.md#danbooru-词表查询与标签自动补全)。

## 联合搜索和预览

[搜索面板](../../app/src/Pages/DanbooruPage/__internal__/SearchPanel/SearchPanel.tsx) 支持 [Danbooru 搜索语法](https://danbooru.donmai.us/wiki_pages/help%3Acheatsheet)。游客的搜索框最多输入三项，其中普通标签最多两个。登录后遵循[账号权限](https://danbooru.donmai.us/wiki_pages/help%3Ausers)，普通会员可搜索三个普通标签，Gold 及以上不限。分级、评分和宽高不占站点标签额度，排序可能占用额度。

标签与元标签框中的 [×](../../app/src/components/ClearableField/ClearableField.tsx) 只清空文字并让输入框保持焦点。“重置”清空左侧搜索条件。两种操作都保留当前结果和勾选，条件有变动时需重新搜索才能提交任务。右侧“清空结果”清除结果、分页和跨页勾选及排除项，保留左侧输入、筛选和下载设置。

分级、排序、宽高、最低评分和收藏数与输入一起发给 `/posts.json`，默认按静态格式和时长过滤。跳过视频、动图、不可访问和缺少必要字段的帖子。每页请求 36 条，按站点原始返回条数判断能否继续翻页，整页被黑名单隐藏时仍可查看后续结果。

新搜索的第一页满 36 条时，工作台用相同条件异步请求 [站点计数](https://github.com/danbooru/danbooru/blob/master/app/controllers/counts_controller.rb) `/counts/posts.json`。站点可能返回缓存或估算值，页面显示“约 N 页”，未扣除黑名单和不可用图片。翻页不重复统计，计数缺失或使用 `random:N` 抽样时仍可按实际结果浏览。

[Gallery](../../app/src/Pages/DanbooruPage/__internal__/Gallery/Gallery.tsx) 按可见区域加载缩略图，按 MD5 临时缓存。左上角勾选图片，悬停或键盘聚焦时右上角显示下载和放大按钮。点击放大后通过 `POST /api/danbooru/original` 按需读取原图，在 [PreviewDialog](../../app/src/components/PreviewDialog/PreviewDialog.tsx) 内缩放、平移或下载。浏览器提交帖子 ID 和该页搜索返回的随机标识，服务端据此查找媒体地址，复核黑名单、MD5 和静态图片格式。单图下载由浏览器保存，弹窗内下载复用已加载的原图，关闭后释放临时地址。

### 原图左侧的标签和帖子信息

打开原图时，[Gallery](../../app/src/Pages/DanbooruPage/__internal__/Gallery/Gallery.tsx) 将当前帖子的标签和信息放入预览弹窗的左栏。左栏独立滚动，右侧保留图片缩放、平移和下载。

- [标签分组](../../app/src/Pages/DanbooruPage/__internal__/Gallery/postDetails.ts)优先采用站点返回的分类，按 Character、Copyright、Artist、General、Meta 排列，隐藏空组。画师、作品、角色和元标签与[标签编辑页](review-app.md#标签分类与输入框)共用[分类配色](../../app/src/theme.css)，通用标签用蓝色。点击标签名在新标签页打开站点搜索，点击「?」查看对应 Wiki。
- 打开原图后，左栏通过 `POST /api/danbooru/tag-counts` 异步查询标签计数。[工作台](../../webui/danbooru.py)用帖子 ID 和搜索标识取回当前帖子的标签并复核黑名单。[客户端](../../tools/danbooru/client.py)用 `search[name_space]` 向 [Danbooru 标签接口](https://danbooru.donmai.us/wiki_pages/api%3Atags) `/tags.json` 批量查询，每批最多 500 个标签，过长的查询提前分批。
- 各标签旁显示站点返回的 `post_count`，悬停可查看完整数值。同一页一分钟内重开同一张图时复用结果。缺少的分类由标签接口补充，仍无法确定的归入 Other。没有可用计数时保留标签名，计数留空，不使用本地词表补数。
- 底部 Information 显示帖子 ID、上传者、发布时间、文件大小、格式、尺寸、来源、分级、评分、收藏数和状态。[网页搜索](../../webui/danbooru.py)通过同一次 `/posts.json` 请求取得这些信息，缺少上传者名称时显示用户 ID。批量任务仍获取完整帖子元数据。

## 提交与手动执行

[TaskForm](../../app/src/Pages/DanbooruPage/__internal__/TaskForm/TaskForm.tsx) 提交到 `.local/danbooru/tasks.json`。在 [TaskList](../../app/src/Pages/DanbooruPage/__internal__/TaskList/TaskList.tsx) 中选择任务并手动执行，同一时间只运行一个任务。切换页面或刷新不停止下载。服务重启后，未完成的运行中任务显示为已停止，待执行任务不会自动启动。

- 全部结果和指定数量保存查询条件，执行时重新查询。普通顺序用帖子 ID 游标，自定义排序按页码翻页。指定数量取过滤后的前 N 个不同帖子，保存目录已有的图片计为跳过，不向后补足。
- `order:random` 需要继续翻页时先保留首批结果，再用官方的 `order:md5` 从第一页按固定乱序补齐并去重，避免每次搜索重新排序造成遗漏。`random:N` 使用站点单次抽样结果。
- “全选本页”将当前页可见图片追加到手动勾选，可跨页累加。手动勾选保存帖子 ID，执行时按 ID 批量读取最新帖子，复核权限和黑名单。
- “全选所有页”切换到全部结果，涵盖尚未浏览的页面。取消单张勾选会将对应 ID 记入任务的排除列表，再选中可撤销排除。执行时重新搜索并排除这些帖子，站点估算的页数不限制下载范围。清空勾选后切换到手动勾选，重新搜索会清空上次勾选和排除项。
- 批量下载默认直接保存到指定目录。勾选“新建子目录”后，[搜索面板](../../app/src/Pages/DanbooruPage/__internal__/SearchPanel/SearchPanel.tsx) 按输入顺序用横杠连接正向标签，保留词内下划线。仅有取反标签时去掉各自的前导横杠，再统一加 `not-` 前缀。分级、排序、宽高、评分和收藏数不参与命名。没有可用标签时默认用 `danbooru`。
- 子目录名可修改，只允许单层名称。提交时记录最终保存路径，手动执行时按需创建目录。同名目录复用，查重和原图、TXT、JSON 的写入都在最终目录内进行。
- 单图和批量下载共用 [download_filename](../../tools/danbooru/tasks.py)，按 `danbooru-<ID>-<角色>-<画师>.<扩展名>` 命名。多个标签以横杠连接，保留标签内的下划线，缺失的类别省略。角色和画师各保留最多 96 个 UTF-8 字节。
- [DownloadTasks](../../tools/danbooru/tasks.py) 按帖子 ID 和保存目录现有图片的 MD5 去重，兼容 `danbooru_<ID>` 旧文件名。写入前验证原图 MD5、格式和帧数，可选的 TXT 和 JSON 与原图同名，不覆盖已有文件。
- 匹配阶段显示已匹配数量，下载阶段按处理量显示进度、跳过与失败数量。首次传输结束后按实际传输速度和剩余数量估算时间。停止后取消尚未发出的请求，在途传输可在读取数据块时中断。停止或失败后可重新执行并跳过已保存图片。

## 网络代理和限速

[官方 API](https://danbooru.donmai.us/wiki_pages/help%3Aapi) 和 CDN 共用[网络代理设置](launcher.md#共享模型与网络代理)。登录、同步、补全、搜索、翻页、标签计数、缩略图、原图和重试全部经过 [DanbooruClient](../../tools/danbooru/client.py) 的两个请求槽，每槽两次请求的发起时间至少相隔一秒，界面无调速选项。账号凭据只发送至 API。

超时弹窗可直达“设置 → 网络代理”。HTTP 429 令两个槽共同退避，按 Retry-After 等待并至多重试一次，没有有效提示时等待三秒。等待超过 30 秒时直接提示稍后重试。

## 验证入口

[客户端测试](../../tests/test_danbooru_client.py) 使用模拟响应检查凭据隔离、限速、超时与过滤。[任务测试](../../tests/test_danbooru_tasks.py) 在临时目录检查任务恢复、翻页、重新筛选、停止重试和同名文件保护。工作台可手动验证登录同步后修改黑名单、跨页勾选、提交后手动执行及代理弹窗。
