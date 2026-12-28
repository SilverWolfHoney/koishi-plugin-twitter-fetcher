# Koishi 插件：Twitter Fetcher（非官方修改版）

[![npm](https://img.shields.io/npm/v/@silverwolfhoney/koishi-plugin-twitter-fetcher.svg)](https://www.npmjs.com/package/@silverwolfhoney/koishi-plugin-twitter-fetcher)
[![npm](https://img.shields.io/npm/dm/@silverwolfhoney/koishi-plugin-twitter-fetcher.svg)](https://www.npmjs.com/package/@silverwolfhoney/koishi-plugin-twitter-fetcher)

> **本仓库是 [`WhiteBr1ck/koishi-plugin-twitter-fetcher`](https://github.com/WhiteBr1ck/koishi-plugin-twitter-fetcher) 的非官方修改版（基于 2.1.2）。**
> npm 包名：`@silverwolfhoney/koishi-plugin-twitter-fetcher`
>
> 在上游基础上补充了：浏览器优先的订阅取数、独立代理浏览器（支持 HTTPS 自签证书代理）、
> 浏览器资源限流与空闲回收、媒体去噪与视频体积上限、合并转发失败降级（Timeout 不重发）、
> `测试群组推送` 只推当前群等修复。
>
> 完整改动与背景见 [PATCHES.md](./PATCHES.md)。需要上游原版请安装 `koishi-plugin-twitter-fetcher`。

一个 Twitter/X 内容获取与订阅插件。支持链接实时解析、用户订阅推送、截图、文本、图片、视频和 X 热榜。


## 升级注意事项

- 媒体下载兼容 Koishi 和 ChatLuna v2。直连与代理都支持原生 Response。使用 buffer 和 base64 时直接读取内存中的媒体。
- 用户订阅按机器人、用户名、群和筛选条件分开记录。首次检查沿用旧用户名记录，无需手动迁移。每轮仍只检查最新一条，失败群下轮重试时若已有更新，将处理最新帖。
- 解析或全部媒体下载失败时，自动任务保留上次进度。部分媒体失败时保留可发送内容并提示。合并转发超时仍按可能已送达处理，避免重复发送。
- 自签 HTTPS 代理优先使用受信任的证书。新增的 `allowInsecureProxy` 默认关闭，若显式启用，专用 Chromium 会忽略所有证书错误，话题搜索会跳过代理证书验证。该选项不影响系统 curl 和 Koishi HTTP 的证书设置。
- 开启 `isProxy` 后，插件默认让推文 API、备用 API、媒体、媒体大小探测、话题搜索和谷歌翻译共用插件独享的 HTTP(S) 代理。`proxyApi` 默认开启，显式设为 `false` 时 API 继续使用宿主 HTTP。插件不会改写系统代理或其他插件的请求。
- 普通 API 解析不依赖 database、Puppeteer、浏览器或 Canvas。启用用户/话题订阅后需要 database，启用截图、浏览器取数或话题搜索后需要 Puppeteer。

## 功能特性

*   **双模工作**: 同时支持链接实时解析和用户后台订阅。
*   **双来源获取**: 推文文本和媒体都可分别选择 API 或浏览器获取。
*   **API 内容归一化**: 统一兼容 vxTwitter 和 fxTwitter 的普通推文、Note Tweet、X Article、引用推文和媒体变体。主来源明确缺正文、媒体或引用内容时才请求另一个来源，并保留已取得的内容。
*   **浏览器可见文本**: 浏览器模式会读取 X 页面上的可见推文文本，适合需要页面翻译结果的场景。
*   **原图策略**: 浏览器媒体模式下，启用原图后会把 `pbs.twimg.com/media` 图片地址改为 `name=orig`。
*   **真 GIF 可选**: 可将 Twitter 动图从 MP4 转为真正的 GIF，需启用 `koishi-plugin-ffmpeg` 服务。
*   **文件发送策略**: 图片和视频可分别选择 buffer、url、base64 或 file 传递方式。
*   **用户与话题订阅**: 后台定时检查指定用户或 `#hashtag` 的新推文，并推送到多个群组。
*   **右侧悬浮侧边栏**: 安装 Koishi 控制台插件后，配置页会显示可拖动的导航控件。
*   **可选 ChatLuna 翻译**: 除 Google 翻译外，也可选择 ChatLuna 已加载的大语言模型翻译推文。
*   **浏览器优先订阅**: 用浏览器取「账号真正的最新推文」，syndication API 仅作 7 天新鲜度限制下的兜底，避免误推置顶/热门旧帖。
*   **独立代理浏览器**: 可只给本插件的浏览器与请求配代理（支持 HTTPS 自签证书代理与账密认证），不影响其它插件共用的 puppeteer。
*   **合并转发降级**: 个别推文媒体被平台拒绝投递时，自动改为纯文本合并转发并在末尾说明；发送超时不会重复推送。

## 安装

1.  从 Koishi 插件市场搜索并安装 `@silverwolfhoney/koishi-plugin-twitter-fetcher`（市场里显示为 `@silverwolfhoney/twitter-fetcher`；上游原版是 `koishi-plugin-twitter-fetcher`）。
2.  安装并启用 `database` 服务。纯 API 链接解析不需要 `puppeteer`。选择浏览器抓取、截图、用户订阅浏览器优先或话题搜索时，再安装并启用 `koishi-plugin-puppeteer`。
3.  若要使用真 GIF 模式，请安装并启用 `koishi-plugin-ffmpeg`。
4.  若要使用 ChatLuna 模型翻译，请安装并启用 `koishi-plugin-chatluna` 以及至少一个模型适配器，并确保 ChatLuna 中已有可用模型。

## 使用
直接在安装有插件的 koishi bot 群组或者私聊发送 x 链接即可，插件会自动解析并发送推文。

### 在 QQ 上发送推文卡片

在「解析设置」里把正文样式选为「图片卡片」即可。想让短帖保持可复制的文字，可以选择「仅长文转图片」。订阅有独立的正文样式开关。已有安装升级后仍使用文字。

下面的配置使用 API 获取原文和可用的简体中文译文。每页卡片、可点击的原帖链接、每张原图和每段视频在 QQ 合并转发中各占一个节点。

```yaml
tweetFetchMode: api
mediaFetchMode: api
apiProvider: fxtwitter
showScreenshot: false
sendText: true
textMode: image
sendMedia: true
parse_showLink: true
useForward: true
parse_enableTranslation: true
parse_targetLang: zh-CN
translationProvider: fxtwitter
```

- 卡片在本机用可选依赖 `@napi-rs/canvas` 绘制。无需浏览器或 X 登录 Cookie。Linux 推荐安装 Noto Sans CJK 和 Noto Color Emoji，安装后重启 Koishi。需要网页截图时仍可单独开启 `showScreenshot`。
- 卡片按字宽换行并自动分页，最多 12 页。可显示作者、头像、认证标记、原文、译文、一层引用、发布时间（UTC+8）和 API 返回的互动数。头像不可用时显示首字母，认证和各项统计缺失时隐藏相应标记。
- 关闭 `sendMedia` 仍可发送正文卡片。关闭 `sendText` 会同时关闭卡片。图片里的链接无法直接点击，建议保留 `parse_showLink` 或 `sub_showLink`。
- 缺少绘图库、中日韩字体或正文超出排版上限时，插件会自动将正文拆成较短的文字消息，保留原有媒体。平台明确拒绝合并转发时，插件再尝试发送文字版。超时意味着投递结果未知，此时不会重发。

## 配置项

### 1. 解析设置

这些选项仅在手动发送链接进行解析时生效。

*   **`showScreenshot`**: 是否发送推文截图。默认 `true`。
*   **`sendText`**: 是否发送提取的推文文本。默认 `true`。
*   **`textMode`** 可选 `text`（纯文字）、`image`（正文图片卡片）、`auto`（默认，仅长文转图片）。
*   **`cardThreshold`** 在 `auto` 下，原文、译文和引用正文的合计长度达到该值时转成图片。默认 `600`，手动与订阅共用。
*   **`sendMedia`**: 是否发送推文中的图片和视频。默认 `true`。
*   **`downloadOriginalImage`**: 是否下载原图。API 模式会继续使用原来的原图规则；浏览器媒体模式会把 `pbs.twimg.com/media` 图片地址改为 `name=orig`。默认 `false`。
*   **`cookie`**: Twitter/X 登录 Cookie，也就是 `auth_token`。
*   **`useForward`**: 是否使用合并转发形式发送。默认 `false`。
*   **`silentParsing`**: 是否关闭解析时的加载提示。默认 `false`。

### 2. 订阅推送内容设置

这些选项仅在后台自动推送订阅推文时生效。

*   **`sub_showLink`**: 推送时是否附带原始推文链接。默认 `true`。
*   **`sub_showScreenshot`**: 推送时是否发送截图。默认 `true`。
*   **`sub_sendText`**: 推送时是否发送文本。默认 `true`。
*   **`sub_textMode`** 订阅推送的正文样式，取值同 `textMode`，默认 `text`。
*   **`sub_sendMedia`**: 推送时是否发送媒体文件。默认 `true`。
*   **`sub_downloadOriginalImage`**: 推送时是否下载原图。默认 `false`。
*   **`sub_useForward`**: 推送时是否使用合并转发。默认 `false`。

### 3. X 热榜设置

插件使用 FxTwitter v2 的 `/2/trends?type=trending&count=20`。查询和所有订阅共用一份内存与数据库缓存，首次查询后每小时最多刷新一次。接口返回 `rank: null` 时会明确显示“按返回顺序排列”，不会伪造官方排名。

* **`enableTrends`** 提供 `X热榜`、`X热榜订阅` 和 `X热榜退订`，默认 `true`，不会自动推送。
* **`trendsCount`** 默认显示 10 条，可设置 1–20 条。
* **`trendsTimezone`** 默认 `Asia/Shanghai`。订阅格式为 `X热榜订阅 08:30`，每天只推送一次。群聊仅群主、管理员或机器人管理员可修改。

示例

    X热榜
    X热榜 5
    X热榜订阅 08:30
    X热榜退订

热榜只显示名称、接口顺序或排名、最近成功获取时间和两次成功快照之间的变化。不会为每个热词请求推文详情，也不会调用 AI。接口失败时保留最后一次有效榜单。

### 字体和图片卡片依赖

图片卡片是可选功能。新安装默认 `textMode: auto`，短帖仍发送文字，达到 `cardThreshold` 的长帖才绘制 PNG。始终输出卡片可设 `textMode: image`。卡片使用 `@napi-rs/canvas` 和 `image-size`，不需要 Puppeteer。

Linux 服务器建议安装 Noto Sans CJK 和 Noto Color Emoji。Alibaba Cloud Linux 示例

    sudo dnf install google-noto-sans-cjk-fonts google-noto-emoji-color-fonts
    fc-cache -f

Debian、Ubuntu 或 Docker 镜像示例

    apt-get update && apt-get install -y fonts-noto-cjk fonts-noto-color-emoji fontconfig
    fc-cache -f

Windows 使用系统已安装字体，通常无需配置固定路径。插件会通过 Canvas 的字体注册表检查中日韩字体。数学粗体、花体和无衬线装饰字母属于少数系统未覆盖的 Unicode 区块时，图片卡片渲染层只将这些字母按 Unicode NFKC 规则转换为等价普通字母，原始推文数据和 Emoji 不会被替换。

没有 Canvas、中文字体或正文超出 12 页上限时，插件自动回退到分段文字，原图和视频仍会发送。卡片里的网址不可点击，保留 `parse_showLink` 或 `sub_showLink` 可发送原帖链接。翻译失败不会阻塞原文。发送超时不会重发，因为平台可能已经收到了第一条。

### 4. 翻译设置

*   **`translationProvider`**: 翻译服务。默认 `google`。
    *   **`fxtwitter`** 请求 fxTwitter 随帖译文。搭配 `apiProvider: fxtwitter` 时复用同一份 API 响应。选择其他来源时会额外查询 fxTwitter。没有匹配目标语言的译文时保留原文，不会再调用其他翻译服务。
    *   **`google`**: 调用 Google 翻译接口（现在几乎已经失效了，不推荐使用）。
    *   **`chatluna`**: 调用 ChatLuna 中选择的大语言模型。需要安装并启用 `koishi-plugin-chatluna` 以及对应的模型适配器。
*   **`chatlunaModel`**: 用于翻译的 ChatLuna 模型。使用 ChatLuna 提供的原生模型下拉选项；选择“无”时使用 ChatLuna 的默认模型。仅在 `translationProvider` 为 `chatluna` 时生效。
*   **`parse_enableTranslation`**: 手动解析时是否开启翻译。默认 `false`。
*   **`parse_targetLang`**: 手动解析翻译目标语言。默认 `zh-CN`。
*   **`sub_enableTranslation`**: 订阅推送时是否开启翻译。默认 `false`。
*   **`sub_targetLang`**: 订阅推送翻译目标语言。默认 `zh-CN`。
*   API 与浏览器能识别出原文语言时，若原文与目标语言相同，Google 翻译和 ChatLuna 翻译都会自动跳过；语言未知时仍会正常翻译。

### 5. 获取方式设置

*   **`apiProvider`**: API 来源。默认 `fxtwitter`。
    *   **`vxtwitter`**: 兼容性较好，返回结构简单，旧版本默认来源。部分 X 长文/Note Tweet 可能只返回短文本片段。
    *   **`fxtwitter`**: 对长文/Note Tweet 的正文支持通常更完整，也会返回替换后的外链文本。返回结构与 vxtwitter 不同，插件会做兼容转换。
*   **`tweetFetchMode`**: 推文文本获取方式。默认 `api`。
    *   **`api`**: 使用上方选择的 API 来源，速度快，不依赖浏览器访问 X 页面。
    *   **`browser`**: 使用 Puppeteer 访问 X 页面并读取页面可见文本。若 X 页面已显示 Grok 翻译，通常能读取到翻译后的文本。
*   **`mediaFetchMode`**: 媒体获取方式。默认 `api`。
    *   **`api`**: 使用上方选择的 API 来源返回的媒体地址。
    *   **`browser`**: 从 X 页面 DOM 和网络响应中提取 `pbs.twimg.com` 与 `video.twimg.com` 媒体地址。

### 6. 文件发送设置

*   **`separateMediaSend`**: 是否将推文媒体独立发送。默认 `false`。开启后，文本和截图先作为主消息发送，推文图片、GIF 和视频会作为后续消息逐条发送。
*   **`imageTransferMode`**: 图片传递方式。默认 `buffer`。
*   **`videoTransferMode`**: 视频传递方式。默认 `buffer`。

四种传递方式的区别：

*   **`buffer`**: Koishi 先下载媒体，再用二进制 Buffer 发送。优点是只有 Koishi 需要能访问 Twitter/X。
*   **`url`**: 直接把远程媒体 URL 交给适配器或 OneBot。优点是不占 Koishi 到 OneBot 的消息体；缺点是 OneBot 或平台端也必须能访问该 URL，如果只有 Koishi 配了代理可能失败。
*   **`base64`**: Koishi 下载媒体后转成 data URL/base64 发送。兼容性直观，但体积会比原文件更大，大文件容易失败。
*   **`file`**: Koishi 下载到本地临时文件后用 `file://` 发送。适合同机部署；如果 Koishi 和 OneBot/NapCat 不在同一容器或同一文件系统中，很容易失败。

*   **`gifMode`**: Twitter 动图处理方式。默认 `video`。
    *   **`video`**: 保持 Twitter 动图的 MP4 视频形态发送，速度快，体积小。
    *   **`realGif`**: 调用 `koishi-plugin-ffmpeg` 提供的 Koishi 服务将 MP4 转成真正的 GIF，再按图片传递方式发送。此模式更耗 CPU，GIF 文件通常也更大。未启用该服务时会回退为视频发送。
*   **`tempPath`**: 临时文件目录，相对于 Koishi 工作目录。`file` 模式和 `realGif` 转换会使用此目录。默认 `data/temp/twitter-fetcher`。

### 6. 订阅设置

*   **`enableSubscription`**: 是否启用订阅功能。默认 `false`。
*   **`platform`**: 用于执行推送的机器人平台，例如 `onebot`。
*   **`selfId`**: 用于执行推送的机器人账号 ID。
*   **`updateInterval`**: 每隔多少分钟检查一次更新。默认 `30`。
*   **`subscriptions`**: 订阅列表。
    *   **`username`**: 要订阅的 Twitter/X 用户名。
    *   **`groupIds`**: 需要推送的群号列表。
    *   **`excludeRetweets`**: 是否排除转推。默认 `true`。
    *   **`tweetFilterMode`**: 最新推文筛选模式。默认 `all`。
*   **`hashtagSubscriptions`**: 话题标签订阅列表。相同标签每轮只搜索一次，再分别向各群推送。
    *   **`hashtag`**: 要订阅的话题标签，可填写 `#AI` 或 `AI`。
    *   **`groupIds`**: 需要推送的群号列表。
    *   **`excludeRetweets`**: 是否排除转推。默认 `true`。
    *   **`excludeReplies`**: 是否排除回复。默认 `true`。
    *   **`tweetFilterMode`**: 可选全部、仅含媒体或仅纯文字。默认 `all`。
    *   **`maxPostsPerCheck`**: 每轮最多扫描的搜索结果数，可设置 10 至 200，默认 `50`。高流量标签应增大此值或缩短检查间隔。

### 7. 调试设置

*   **`logDetails`**: 是否在控制台输出详细分步日志。默认 `false`。

## 命令

以下命令只有启用订阅功能后才可用。

*   `测试推特用户推送 <username:string>`: 测试获取指定用户的最新推文，并发送到当前会话。
*   `测试话题标签推送 <hashtag:string>`: 搜索指定话题的最新推文并发送到当前会话，不修改任何订阅水位。
*   `测试群组推送`: 通过配置的机器人在当前群测试该群的用户订阅，不写入推送进度。

## Twitter/X auth_token 获取

1.  在浏览器打开 https://x.com 并登录。
2.  按 F12 打开开发者工具。
3.  打开 Application 或 应用 面板。
4.  在 Cookie 中选择 `https://x.com`。
5.  找到 `auth_token`，复制它的值到插件配置中的 `cookie`。

## 注意事项

*   API 模式依赖所选 API 来源的可用性。`vxtwitter` 通常兼容性较好；`fxtwitter` 对长文/Note Tweet 正文通常更完整。
*   浏览器模式依赖 X 前端页面结构，X 页面更新可能导致提取失败。
*   浏览器媒体模式只会发送目标推文 DOM 中确认过的媒体。遇到年龄墙、敏感内容遮挡或登录墙导致目标媒体不可见时，会返回空媒体，避免误发头像、图标或页面资源。
*   浏览器媒体模式对图片较稳，对视频只能尽量提取目标推文页面和网络响应中可确认属于该推文的候选地址。
*   真 GIF 模式需要启用 `koishi-plugin-ffmpeg`，转换会增加 CPU 和发送时间。插件只调用 Koishi 上下文中的 `ffmpeg` 服务。
*   非 `file` 模式下，下载和 GIF 转换产生的临时输入、输出文件会在发送元素生成后删除。`file` 模式需要给适配器读取本地文件的时间，因此会延迟清理。
*   `buffer` 和 `base64` 对大视频不友好，OneBot WebSocket 可能因消息体过大断开。
*   `file` 模式要求 Koishi 与适配器能访问同一份本地文件路径。
*   ChatLuna 是可选依赖。翻译已适配 ChatLuna v2（`cordis` 架构，`ctx.ai` 流式接口）；未安装 ChatLuna 时，默认的 Google 翻译和其他插件功能不受影响。
*   话题标签搜索必须使用有效的 `auth_token`。插件会先通过 Puppeteer 打开 `x.com`，在内存中取得搜索所需的 `ct0`。
*   话题搜索启用 `isProxy` 时使用插件独享的 HTTP(S) 代理，否则使用宿主 HTTP 服务。X 的内部接口和限流规则可能变化，搜索失败只会影响话题订阅，不会影响链接解析和原有用户订阅。

##  致谢

*   **Koishi**: 提供了一切的基础。
*   **`vxtwitter.com`**: 提供了稳定、好用的推文解析 API。
*   **`fxtwitter.com`**: 提供了对长文/Note Tweet 更完整的推文解析 API。
*   **`@the-convocation/twitter-scraper`**: 提供 Twitter/X 话题搜索能力。
*   **shangxue 的 `bilibili-videolink-analysis` 插件**: 本插件的文件处理方案深受其启发，特此感谢。
*   特别鸣谢：Google Gemini 2.5 Pro。

## 更新日志

*   **v1.1.0（本修改版）**: 适配 ChatLuna v2（cordis）。翻译改用 `ctx.ai.chat().bind()` 流式接口；临时目录改用 `process.cwd()`（v2 下无 `ctx.baseDir`）；代理媒体下载增加 `curl` 回退，兼容 `Response` / `Buffer` / `{ data }` 三种返回形态。
*   **v2.1.2**: 原文与目标语言相同时自动跳过 Google 翻译和 ChatLuna 翻译，避免重复翻译和额外请求。
*   **v2.1.1**: 修复部分 ChatLuna 模型返回的换行转义字符和数字型 HTML 实体被原样发送的问题。
*   **v2.1.0**: 新增话题标签订阅。新增 ChatLuna 翻译服务，可从 ChatLuna 当前加载的模型中选择翻译模型；修复 Google 翻译长文本请求；修复订阅推文因 URL 参数变化重复推送，并隔离不同群的发送失败。
*   **v2.0.4**: 新增 API 来源选择，支持 `vxtwitter` 与 `fxtwitter`。`fxtwitter` 对长文/Note Tweet 正文支持更完整，并已兼容其返回结构。
*   **v2.0.3**: 增强浏览器获取模式的正文提取逻辑。当 X 页面未提供标准 tweetText 节点但目标推文 DOM 已加载时，会尝试从目标推文可见文本中提取正文。
*   **v2.0.2**: 修复 v2.0.1 中浏览器媒体安全日志类型不匹配导致的 TypeScript 编译错误。
*   **v2.0.1**: 修复浏览器媒体模式在年龄墙、敏感内容遮挡或登录墙下可能误发头像、图标等页面资源的问题。现在只会发送目标推文 DOM 中确认过的媒体。
*   **v2.0.0**: 新增右侧悬浮侧边栏、推文/媒体获取方式选择、浏览器媒体原图策略、GIF 转换、图片/视频文件发送方式设置、媒体独立发送开关。
*   **v1.1.6**: 新增原图下载功能，支持在解析和推送时分别配置是否下载最高画质原图。
*   **v1.1.5**: 新增静默解析选项，可关闭解析链接时的加载提示。
*   **v1.1.3**: 修复置顶和转推的关键词识别问题。
*   **v1.1.2**: 所有 `h.image()` 和 `h.video()` 的调用不再使用 Base64 字符串，改用 buffer 发送媒体文件。
