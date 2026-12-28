# 修改记录（相对上游 `koishi-plugin-twitter-fetcher` 2.1.2）

## 可选服务冷启动修复（1.2.2）

- 修复 ChatLuna v2 / cordis 冷启动时报 `cannot get property "ffmpeg" without inject` 导致整个插件加载中断的问题：`apply` 阶段与各功能改用 `ctx.get()` 动态获取 `ffmpeg` / `puppeteer` / `chatluna` / `ai` / `database` 等可选服务，不再依赖插件加载瞬间的服务快照；缺少服务时订阅检查、翻译、浏览器等按功能安全降级。FFmpeg 可用性检查延迟到启动稳定后执行，避免冷启动瞬间误报，并补充对应回归测试。

## HTTP 运行时依赖修复（1.2.2）

- 将 undici 纳入插件构建，修复 ChatLuna v2 独立加载入口时的模块缺失，避免启动失败导致所有推文无响应。保留 npm 依赖声明与许可证；新增拒绝外部 undici 加载的本地 CONNECT 代理回归测试。

## 数学装饰字母渲染修复（1.2.1）

- 图片卡片渲染层仅对 Unicode 数学字母数字符号区块（U+1D400–U+1D7FF）执行 NFKC 归一化，避免缺少数学字体的环境显示豆腐块；原始推文文本和 Emoji、中文、日文、韩文均保持不变。新增离线回归样例。

## 可选推文卡片（1.2.0）

- 新增手动解析 `textMode` 和订阅 `sub_textMode`，两者均默认使用文字。可始终输出 PNG 卡片，也可以只在正文、译文和引用合计达到 `cardThreshold` 时转成卡片。
- 本地 Canvas 按实际字宽绘制原文、译文、引用和作者信息。头像仅允许 Twitter 头像 CDN，沿用插件媒体代理并限制下载时间、大小和解码尺寸。缺少渲染依赖或正文过长时回退到分段文字。
- 新增可选的 fxTwitter 随帖译文。只展示 API 提供的译文，翻译请求失败时保留获取原文的普通 API 路径。
- QQ 合并转发中的卡片、链接、原图和视频分别成节点。保留单独发送媒体、平台拒绝降级和超时不重复发送的行为。

## 稳定性与 X 热榜（1.2.0）

- 统一处理 `\\n`、`\\r\\n`、`\\r`、`\\v`、`\\f`、NEL、Unicode 行分隔符和段落分隔符。之前 Canvas 的 `measureText()` 只返回最长行宽度，正文内的 U+2028 会让下一段复用上一条基线，造成截图中的叠字。现在排版前由分页器拆分硬换行，并新增回归样例覆盖真实 NFT_Chen 推文。
- 普通 API 解析移除硬依赖。Puppeteer、Canvas、Canvas 相关字体和数据库都按功能懒加载。新增 90 秒、64 条上限的成功响应缓存、同键在途请求合并、媒体和卡片请求合并以及按 Retry-After 的来源冷却。残缺、错误和超大响应不进入成功缓存。
- 链接解析接受 x.com、twitter.com、移动端链接、FxTwitter/VxTwitter 包装链接和 i/web/status，统一为安全的状态路径。
- 新增 `X热榜`、`X热榜订阅 HH:mm` 和 `X热榜退订`。使用实测可用的 FxTwitter v2 `/2/trends`，公共缓存每小时最多一次，跨重载保留最近两次成功快照。接口返回空排名时不伪造官方排名，变化只在两个快照具有相同排名语义时计算。定时发送按会话保存，群聊修改需要管理员权限，发送前持久化每日 claim，超时不重复发送。

## API 完整性与独享代理重构（1.2.0）

- 抽出 `src/tweet-api.ts`，统一归一化 vxTwitter 和 fxTwitter 的普通推文、Note Tweet、X Article、引用推文及图片、视频和动图变体。只在主来源明确缺少正文、媒体或引用内容时查询另一个来源，失败时保留主来源已有内容并在消息中说明缺失项。
- 抽出 `src/http.ts`。开启 `isProxy` 时由插件自己的 undici `ProxyAgent` 负责 API、备用 API、媒体、大小探测、搜索和翻译，避免旧版 Koishi 忽略 `proxyAgent` 配置后静默直连。关闭 `proxyApi` 仍可让 API 走宿主 HTTP，媒体在启用插件代理时始终走独享代理。
- 将 Puppeteer 改为可选服务。纯 API 链接解析、正文和媒体发送不再因为实例没有 Puppeteer 而停用。显式浏览器功能仍给出清晰的服务缺失提示。
- 增加原始链接、作者时间、引用帖子及媒体的配置和输出，并补充归一化、代理、可选浏览器和旧宿主兼容测试。

- 上游仓库：<https://github.com/WhiteBr1ck/koishi-plugin-twitter-fetcher>
- 基线版本：`2.1.2`（commit `43f6b26`）
- 许可证：MIT（与上游一致，见 [LICENSE](./LICENSE)）
- 本修改版：`@silverwolfhoney/koishi-plugin-twitter-fetcher@1.2.2`

本修改版保留上游 2.1.2 的全部功能（话题标签订阅、ChatLuna 模型翻译、订阅去重与逐群投递跟踪、Google 翻译分段），
在此基础上叠加了一批针对国内网络环境与 NapCat/QQ 场景的修复。以下按功能列出。

## 1.1.3 修复

- HTTP 直连和代理使用统一的媒体读取逻辑，兼容新旧响应。话题搜索直接复用原生 Response。
- 浏览器不再扫描系统临时目录，代理证书例外调整为显式开启。用户推送改用逐群进度，话题进度不回退。升级行为见 README。
- 打包时自动构建控制台和服务端，新增运行时行为测试。以下章节保留历次修改背景。

## 1. 订阅取数：浏览器优先

**问题**：`syndication.twitter.com/srv/timeline-profile/screen-name/<user>` 返回的并不是时间线，而是
Top（热门）榜 —— `entries` 顺序与时间无关，`pageProps.latest_tweet_id` 等于 `entries[0]`（往往是置顶帖），
账号真正的最新推文根本不在响应里。原实现取 `entries[0]`，会把几年前的置顶/热门帖当成「最新推文」推送，
并写进 `last_tweet_url`，此后新推文因「链接没变化」被静默漏推。

**修改**：

- 新增 `getLatestTweetUrl(ctx, puppeteer, ...)`：**浏览器优先**，只有浏览器彻底失败时才走 API 兜底；
- 新增 `getLatestTweetUrlByApi`（兜底路径）：
  - 不再取 `entries[0]`，遍历全部 entries 取 `created_at` 最新的一条；
  - 缺 `created_at` 的条目直接丢弃；
  - 仅当最新一条落在 **7 天**内才采用，否则判定「无更新」—— 宁可漏、不误推旧热帖；
  - `429` 冷却保留（10 分钟），命中后直接走浏览器。
- 新增 `isMediaTweet` / `targetGroupKeys` / `TRANS_API_COOLDOWN_UNTIL`。

## 2. 代理支持（只影响本插件）

新增配置项：

```text
isProxy:   Schema.boolean().default(false)   // 总开关
proxyHost: Schema.string().default('http://127.0.0.1:7890')
proxyApi:  Schema.boolean().default(false)   // API 请求是否也走代理
```

- 按需启动**独立浏览器实例**（`BrowserManager`），`--proxy-server` 只给本插件，不碰共享的 `ctx.puppeteer`；
- 代理账密不能内联进 `--proxy-server`（Chromium 报 `ERR_NO_SUPPORTED_PROXIES`），凭据由 `page.authenticate()` 提供；
- 代理为 HTTPS（自签证书）时追加 **`--ignore-certificate-errors`**，否则 Chromium 在「连代理」的 TLS 握手阶段就失败；
- 所有 HTTP 出口（syndication API、vxtwitter/fxtwitter、谷歌翻译、媒体下载）统一带 `proxyAgent`。

## 3. 浏览器资源防护

- 懒启动，空闲 **5 分钟**自动关闭；所有定时器 `unref()`；
- 三重保护：并发信号量 `BROWSER_MAX_PAGES = 1`、页面持有超时 **3 分钟**、浏览器空闲 **5 分钟**；
- `cleanupChromeProfiles()`：启动后每 5 分钟清一次残留 profile（保护期 3 分钟内的不动）。

> 背景：代理连接 hang 住时 chromium 曾堆积到 40 个、`load average` 冲到 55，导致 docker/sshd 无响应。

## 4. 页面加载（`loadTweetPage` / `gotoPage`）

- 统一 `waitUntil: 'domcontentloaded'`：X 页面网络永不空闲，`networkidle2` 实测 30s 必然超时；
- 等待条件改为「出现第一条**非置顶**推文」，而不是任意 `article`（首条往往是置顶帖，提取逻辑会跳过它）；
- 超时放宽：订阅路径 `waitMs 50s / gotoMs 45s`，截图路径 `40s / 45s`（经代理首条推文约 19–28s 才出现）；
- 重试 3 次（`reload`），`closed / detached / Target` 类错误直接抛出。

## 5. 媒体

- `MEDIA_NOISE` 排除 `profile_images|profile_banners|/emoji/|hashflags|card_img|abs.twimg.com`（避免把头像当媒体）；
- `getVideoId()` 把「视频封面」与真实视频统一归一到 `video:<id>` 键；
- `maxVideoMB`（先发 `Range: bytes=0-0` 探测远端大小，不下载整个文件）+ `skipVideo`；
- `imageTransferMode/videoTransferMode = url` 在开代理时自动降为 `buffer`（NapCat 直连 twimg 国内不通）；
- `fetchFileViaProxy()`：**绕过 `ctx.http.file()`** —— 它内部只透传 `timeout`，会静默丢弃 `proxyAgent`。

## 6. 合并转发

- 每个媒体拆成独立 `<message>` 节点：`adapter-onebot` 的 `flush()` 在 `forward` 分支会把累积 children 打包成
  一个 node，导致 QQ 安卓对「单节点多条媒体」只能点开第一张；用 `<message>` 包裹后逐个可点，整体仍是同一个合并转发；
- 发送失败降级为纯文本 + `⚠️ 媒体发送失败（可能因文件过大或平台审核），已省略。`；
- **`Timeout` 类错误不降级重发**：超时的那条往往已经投递成功，重发会导致同一条推文出现两次；
- 发送统一走 `session.bot.sendMessage()`，不用 `session.send()`（后者会 `catch` 掉发送异常并返回空，降级逻辑永远不触发）。

## 7. 订阅推送

- `测试群组推送` 只推**当前群**（按 `session.guildId ?? session.channelId` 过滤），不再推所有群；
- 手动测试**不写库**（避免把测试当成已推送，导致正式检查漏掉这条推文）；
- 群号统一转字符串比较（配置里是字符串、`session.guildId` 可能是数字）；
- 与上游 2.1.2 的逐群投递跟踪合并：逐群 try/catch，仅当至少 1 个群成功后推进 `last_tweet_url`。

## 8. 翻译

- 保留上游 2.1.2 的 `translationProvider`（google/chatluna）、ChatLuna 模型翻译、同语言跳过、谷歌分段；
- 额外支持 Koishi 的 `translator` 服务（chatluna-translator）：默认（谷歌）路径下若存在该服务则优先使用；
- 翻译标签按实际来源动态生成：`【翻译】` / `【ChatLuna 翻译】` / `【谷歌翻译】`；
- 谷歌翻译请求带 `proxyAgent`（`isProxy` 开启时）。

## 9. ChatLuna v2（cordis）适配

**背景**：ChatLuna v2（`cordis` 架构，AI 服务由 `@chatluna/ai-runtime` 提供）移除了 v1 的
`ctx.chatluna.createChatModel()` / `model.invoke()`，同时 cordis 上下文中不再提供 `ctx.baseDir`。
翻译、临时目录、代理媒体下载三处需要相应调整，否则在新架构下会静默失效。

**修改**：

- `translateTextWithChatLuna()` 改用 ChatLuna v2 的流式接口：

  ```ts
  const bound = await ctx.ai.chat(modelName).bind()
  for await (const part of bound.call({
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    system: 'You are a translation engine.',
  })) {
    if (part?.type === 'text') raw += part.delta ?? ''
  }
  ```

  - 可用性检查改为 `if (!ctx.ai?.chat)`，未检测到 v2 AI 服务时打 warn 并返回 `null`；
  - 模型回退顺序：`chatlunaModel || ChatLuna 默认模型 || '@chat'`；
  - 删除 `chatlunaModelRef` / `chatlunaModelName` 模型引用缓存（v2 的 `bind()` 自行管理连接）；
  - `inject.optional` 补上 `'ai'`，未安装 ChatLuna v2 时插件仍可正常加载，仅翻译不可用。
- `getTempDir()` 改用 `resolve(process.cwd(), config.tempPath || 'data/temp/twitter-fetcher')`：
  cordis / ChatLuna v2 的 Koishi 上下文中没有 `ctx.baseDir`，改用进程工作目录。
- `fetchFileViaProxy()` 增加 **curl 回退**：
  - 部分 v2 环境下 `ctx.http` 的返回形态不固定（`Response` / `Buffer` / `{ data }` 均出现过），统一归一成 `Buffer`；
  - http 通道抛错或返回空数据时打 warn，再用
    `child_process.spawn('curl', ['-sSL', '--max-time', '60', ...(代理 ? ['-x', 代理地址] : []), '-A', 'Mozilla/5.0', url])`
    重新下载；
  - 回退路径的返回值结构保持 `{ type, mime, filename, data }`，调用方无需改动。

## 1.1.1 补丁（话题标签搜索修复）

- **根因一：root 下 chromium 起不来**。`koishi-plugin-puppeteer` 未传 `--no-sandbox` 时，root 环境直接启动失败，`ctx.puppeteer.page()` 抛 `Cannot read properties of undefined (reading 'newPage')`。话题搜索改用插件自己的浏览器实例（`getBrowser()`），走代理并复用其 `--no-sandbox` 与 `--ignore-certificate-errors` 参数；部署时若没有配代理，仍需给 `koishi-plugin-puppeteer` 补上 `args: [--no-sandbox, --disable-setuid-sandbox]`。
- **根因二：搜索请求绕过代理**。话题搜索的 GraphQL 请求原先直连 `api.x.com`，在国内网络下必然失败；现在统一走插件配置的代理。
- **根因三：平台 http 层拿不到响应体**。经 `ctx.http` 转发时返回空 body，`JSON.parse` 报 `Unexpected end of JSON input`。改为用 `undici` 的 `ProxyAgent`（`proxyTls/requestTls.rejectUnauthorized = false`，兼容自签证书代理）直发请求，未配代理时退回 `ctx.http`。
- **根因四：清理临时目录误删在用 profile**。`cleanupChromeProfiles` 按 mtime 判断，可能删掉正在运行的 chromium 的 `puppeteer_dev_chrome_profile-*` 目录，导致浏览器假死、`page()` 永远排队。现在会先扫描 `/proc` 跳过正在使用的目录（仅 Linux）。
- 构建脚本新增 `--external:undici`。

## 与上游的兼容性

- 配置项只增不减，上游已有配置可原样迁移；
- 数据库只新增 `twitter_hashtag_states`（上游 2.1.0 引入），`twitter_subscriptions` 结构未变；
- 话题标签订阅、ChatLuna 翻译、订阅去重等上游 2.1.x 功能全部保留。

## 构建与发布

```bash
npm install
npm run build        # esbuild -> lib/index.js；tsc -> lib/index.d.ts
npm run test:patch
npm pack --dry-run   # prepack 生成 lib 和 dist，核对清单
npm publish --access public
```

## 许可

本项目以 **MIT** 许可发布（与上游一致）。原版版权归 WhiteBr1ck 所有；本修改版的改动同样以 MIT 提供。
