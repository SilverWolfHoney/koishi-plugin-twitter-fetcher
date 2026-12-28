# Koishi Twitter / X Fetcher

<p align="center">
  <strong>把 X 推文稳定地带进 Koishi、QQ 和 ChatLuna v2</strong><br>
  <sub>API、浏览器、媒体、翻译、订阅、图片卡片与 X 热榜</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@silverwolfhoney/koishi-plugin-twitter-fetcher"><img src="https://img.shields.io/npm/v/@silverwolfhoney/koishi-plugin-twitter-fetcher" alt="npm version"></a>
  <a href="https://github.com/SilverWolfHoney/koishi-plugin-twitter-fetcher/blob/main/LICENSE"><img src="https://img.shields.io/github/license/SilverWolfHoney/koishi-plugin-twitter-fetcher" alt="license"></a>
  <a href="https://github.com/SilverWolfHoney/koishi-plugin-twitter-fetcher/pulls"><img src="https://img.shields.io/github/issues-pr/SilverWolfHoney/koishi-plugin-twitter-fetcher" alt="pull requests"></a>
</p>

> 这是 [`WhiteBr1ck/koishi-plugin-twitter-fetcher`](https://github.com/WhiteBr1ck/koishi-plugin-twitter-fetcher) 的社区维护版本，npm 包名为 `@silverwolfhoney/koishi-plugin-twitter-fetcher`。
>
> 适合 Koishi、OneBot / NapCat 和 ChatLuna v2。插件不会修改宿主代理，只为本插件的 API、媒体、头像、翻译和浏览器请求提供独立配置。

## 先看效果

下面的卡片来自实际运行环境，涵盖长文、多语言、翻译和数学字母。图片资源位于 [`docs/images`](./docs/images)。

<p align="center">
  <img src="./docs/images/twitter-card-unicode.png" alt="含数学字母和特殊字符的推文卡片" width="31%">
  <img src="./docs/images/twitter-card-long.png" alt="长文推文卡片" width="31%">
  <img src="./docs/images/twitter-card-bilingual.png" alt="中英双语推文卡片" width="31%">
</p>

| 场景 | 卡片内容 |
| --- | --- |
| Unicode 与字体回退 | 数学粗体、花体、特殊符号、多语言与 Emoji |
| 长文与分页 | 自动换行，按页发送，保留作者、时间和互动数据 |
| 翻译与原文 | 原文、译文和引用推文分区展示 |

## 功能概览

- **链接解析** 支持 `x.com`、`twitter.com`、`vxtwitter.com` 和 `fxtwitter.com` 链接
- **API / 浏览器双模式** 文本和媒体可以分别选择获取方式
- **完整内容归一化** 兼容普通推文、Note Tweet、X Article、引用推文和媒体变体
- **媒体发送** 支持图片、GIF、视频、原图下载和独立媒体发送
- **图片卡片** 支持纯文字、仅长文转卡片和始终发送卡片三种模式
- **字体回退** 自动检测中日韩字体、Emoji 字体和装饰性 Unicode，缺失时回退为可读文本
- **翻译** 支持 FxTwitter 随帖译文、Google 翻译和 ChatLuna 模型
- **订阅推送** 支持用户订阅、话题订阅、筛选条件和失败重试
- **X 热榜** 使用 FxTwitter v2 `/2/trends`，全局缓存、定时订阅和榜单变化提示
- **合并转发** 支持 QQ 合并转发，投递异常时降级为文字消息，避免重复发送

完整改动背景和兼容性说明见 [`PATCHES.md`](./PATCHES.md)。

## 安装

### Koishi 插件市场

在 Koishi 控制台搜索并安装 `@silverwolfhoney/koishi-plugin-twitter-fetcher`。

### 命令行

```bash
npm install @silverwolfhoney/koishi-plugin-twitter-fetcher
```

ChatLuna v2 手动部署优先使用完整 npm 安装包。构建入口已内置 HTTP 代理运行时（undici），不再依赖宿主恰好安装同名模块；图片卡片、浏览器等可选功能仍需相应依赖和服务。


### 按功能安装依赖

| 功能 | 依赖 |
| --- | --- |
| API 链接解析 | 无额外依赖 |
| 用户或话题订阅 | `database` 服务 |
| 浏览器取数、截图、话题搜索 | `koishi-plugin-puppeteer` |
| 真 GIF 转换 | `koishi-plugin-ffmpeg` |
| ChatLuna 翻译 | `koishi-plugin-chatluna` 与一个模型适配器 |
| 图片卡片 | `@napi-rs/canvas`、`image-size`，项目依赖会自动安装 |

## 最小配置

这套配置适合 API 取数、代理媒体和自动卡片。`proxyHost` 只需要填写你的代理地址，插件不会修改其他插件的网络请求。

```yaml
tweetFetchMode: api
mediaFetchMode: api
apiProvider: fxtwitter

isProxy: true
proxyHost: http://127.0.0.1:7890
proxyApi: true

sendText: true
sendMedia: true
textMode: auto
cardThreshold: 600
useForward: true
parse_showLink: true
```

### 常用命令

直接发送 X 链接即可解析。

```text
X热榜
X热榜 5
X热榜订阅 08:30
X热榜退订
```

测试订阅时，插件提供以下命令。它们只向当前会话发送测试消息，不改变订阅水位。

```text
测试推特用户推送 <username>
测试话题标签推送 <hashtag>
测试群组推送
```

## 图片卡片

`textMode` 控制正文表现形式。

| 值 | 行为 |
| --- | --- |
| `text` | 发送可复制的纯文字 |
| `auto` | 默认值。短帖发送文字，达到 `cardThreshold` 后绘制卡片 |
| `image` | 始终绘制 PNG 卡片 |

卡片会保留作者头像、认证标记、原文、译文、一级引用、发布时间和互动数。正文按字宽换行，最多 12 页。图片里的网址不可点击，建议保留 `parse_showLink` 或 `sub_showLink`。

### 字体安装

Linux 服务器建议安装 Noto 字体。安装完成后重启 Koishi。

**Alibaba Cloud Linux**

```bash
sudo dnf install -y google-noto-sans-cjk-fonts google-noto-emoji-color-fonts fontconfig
fc-cache -f
```

**Debian、Ubuntu 或 Docker**

```bash
apt-get update
apt-get install -y fonts-noto-cjk fonts-noto-color-emoji fontconfig
fc-cache -f
```

Windows 使用系统字体即可。插件会检测字体覆盖情况。数学粗体、花体和无衬线装饰字母在系统缺字时会在渲染层转换为等价普通字母，原始 API 数据、中文和 Emoji 不会被全局替换。

缺少 Canvas、字体或排版空间不足时，插件会自动回退为分段文字，媒体仍会继续发送。

## 代理与 API

`isProxy` 开启后，插件自己的 API、备用 API、媒体、头像、媒体大小探测、话题搜索和翻译请求可以共用 `proxyHost`。

- `proxyApi: true` 让 API 请求也走插件代理
- `tweetFetchMode: api` 适合快速解析和低资源部署
- `tweetFetchMode: browser` 适合读取 X 页面可见文本或页面翻译
- `mediaFetchMode: api` 使用 API 返回的媒体地址
- `mediaFetchMode: browser` 从页面和网络响应中提取媒体地址
- `allowInsecureProxy` 默认关闭，仅在明确需要自签证书代理时开启

`buffer` 是默认的图片和视频传递方式。`url` 需要 NapCat 或 OneBot 端也能访问 Twitter 媒体地址。`base64` 兼容性好但消息体更大。`file` 适合同机部署，跨容器时需要共享文件系统。

## 订阅与 X 热榜

### 用户和话题订阅

订阅按机器人账号、用户名、群组和筛选条件隔离。解析失败会保留上次进度，下一轮继续重试。话题搜索需要有效的 X `auth_token`。

### X 热榜

热榜使用 FxTwitter v2 的 `/2/trends?type=trending&count=20` 接口。

- 所有用户和群聊共享同一份内存与数据库缓存
- 默认每小时最多刷新一次，正常情况下每天约 24 次请求
- 支持主动查询和按时间订阅
- 展示名称、排名、更新时间以及新上榜、上升、下降
- 接口异常时保留最后一次有效榜单，并标注成功获取时间
- 不会为每个热词请求推文详情，也不会调用额外 AI 服务

## 配置速查

### 解析设置

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `showScreenshot` | `false` | 是否发送 X 页面截图 |
| `sendText` | `true` | 是否发送正文或卡片 |
| `textMode` | `auto` | `text`、`auto` 或 `image` |
| `cardThreshold` | `600` | `auto` 模式转卡片的长度阈值 |
| `sendMedia` | `true` | 是否发送图片、GIF 和视频 |
| `useForward` | `false` | 是否使用合并转发 |
| `silentParsing` | `false` | 是否关闭解析提示 |

### 订阅推送

`sub_showLink`、`sub_sendText`、`sub_sendMedia`、`sub_useForward` 和 `sub_downloadOriginalImage` 与解析设置含义一致。`sub_showScreenshot` 默认 `false`，`sub_textMode` 默认 `auto`。

### 媒体设置

- `downloadOriginalImage` 控制是否请求最高画质图片
- `separateMediaSend` 控制媒体是否拆成后续消息
- `imageTransferMode` 和 `videoTransferMode` 支持 `buffer`、`url`、`base64`、`file`
- `gifMode` 支持 `video` 和 `realGif`
- `tempPath` 默认 `data/temp/twitter-fetcher`

控制台 schema 会随着版本更新，推荐优先使用控制台中的字段说明。

## 常见问题

### 图片里出现方框

安装 Noto CJK 和 Emoji 字体后运行 `fc-cache -f`，重启 Koishi，再检查 `textMode` 是否启用了卡片。插件会对少数数学字母执行渲染层回退，不会修改推文原文。

### API 有正文但媒体失败

先确认 `mediaFetchMode: api`、`sendMedia: true` 和 `imageTransferMode: buffer`。如果只有 Koishi 能访问代理，避免使用 `url`。检查 `proxyApi` 和 `proxyHost` 是否同时生效。

### QQ 合并转发失败

保持 `useForward: true` 即可。插件会在平台拒绝媒体节点时发送文字版，发送超时不会重复投递。

### 翻译失败

翻译失败不会阻塞原文。可以先使用 `translationProvider: fxtwitter`，它会复用 FxTwitter 返回的随帖译文。

### 视频过大

优先使用 `buffer`，必要时开启 `separateMediaSend`。`base64` 会放大消息体，`file` 需要发送端与 Koishi 共享路径。

## 开发与验证

```bash
npm install
npm run build
npm test
```

测试样本保存在 `tests/fixtures`，覆盖普通英文、Unicode 粗体与花体、中文、日文、韩文、Emoji、混合文本和长文换行。修改字体或卡片布局时，建议先运行回归测试，再在实际 OneBot / NapCat 环境发送到自己的账号。

## 相关链接

- [npm](https://www.npmjs.com/package/@silverwolfhoney/koishi-plugin-twitter-fetcher)
- [FxTwitter API 文档](https://docs.fxembed.com/api/twitter/)
- [Koishi](https://koishi.chat/)
- [变更记录](./PATCHES.md)

## 致谢

感谢 Koishi、vxtwitter、fxtwitter、`@the-convocation/twitter-scraper`、shangxue 的 `bilibili-videolink-analysis` 插件，以及所有提交问题和测试反馈的使用者。
