# 懒猫下载扩展 · LazyCat Downloader Extension

像 IDM / NDM 一样，把 Chrome 里的下载一键交给 **懒猫微服下载器**（NAS 上的「懒猫下载器」应用）。
不依赖懒猫 AI 浏览器 / AI 助手，普通 Chrome、Edge 等 Chromium 浏览器均可使用。

> 非官方社区项目，与懒猫微服官方无关联。需要你的微服上已安装「懒猫下载器」应用。

## 功能

| | |
|---|---|
| **接管浏览器下载** | 弹出「下载文件信息」窗口（可改文件名）→ 下载到网盘 / 经网盘下载到本地 / 本机下载 / 取消；或自动模式直接发送，失败自动回到本机下载。可按扩展名、最小体积过滤。按住 **Alt / Option** 点击链接跳过接管。 |
| **视频嗅探** | 自动捕获网页中的 mp4 / webm / m3u8 / mpd 等媒体，工具栏图标显示数量；鼠标移到视频上出现「下载到 NAS」浮动按钮。 |
| **页面视频解析** | 交给 NAS 端 yt-dlp / N_m3u8DL-RE 解析，支持大量视频网站；YouTube、B 站、X 自动携带浏览器中的登录。可选默认画质。 |
| **右键菜单** | 下载链接、图片 / 视频、选中文本里的链接（含 magnet、ed2k、thunder）、此页面视频、**此页全部链接**（批量选择、按类型筛选）。 |
| **保存位置** | 「下载到网盘」或「经网盘下载到本地」（先下载到网盘，完成后由懒猫客户端自动下载到本机）。设置页设默认值，工具栏面板和确认窗口可直接选择。 |
| **任务面板** | 在工具栏面板查看 NAS 任务进度和速度，暂停 / 继续 / 重试 / 删除；粘贴多条链接批量添加。 |

## 安装

1. 到 [Releases](https://github.com/wtj-0527/lazycat-downloader-extension/releases/latest) 下载 `lazycat-downloader-extension-<版本>.zip` 并解压。
2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），打开右上角 **开发者模式**。
3. 点 **加载已解压的扩展程序**，选择解压出的 `lazycat-downloader-extension` 文件夹。
4. 在自动打开的设置页填写 **微服名称**（即 `https://downloader.<微服名称>.heiyu.space` 中的那一段），点 **测试连接**。
   提示未登录时，点 **打开下载器登录**，在浏览器里登录懒猫微服一次即可。

> 如果之前装过懒猫官方的「懒猫下载器」浏览器插件，建议先移除，避免右键菜单重复。

## 使用

- **下载文件**：像平常一样点下载链接，在弹窗中选「下载到 NAS」。也可以在设置里改为「自动」。
- **下载视频**：鼠标移到视频上点「下载到 NAS」，选「此页面视频（自动解析）」或嗅探到的媒体文件；或点工具栏图标 →「下载此页面视频」。
- **批量下载**：页面空白处右键 →「下载此页全部链接…」，勾选后发送。
- **磁力 / ed2k**：选中文本右键，或在工具栏面板「添加链接」里粘贴。

## 已知限制

- 需要登录网站才能下载的普通文件，NAS 无法使用浏览器中的登录，可能下载失败；此时请选「本机下载」。（YouTube、B 站、X 视频除外，会自动携带登录。）
- 下载器暂不支持为磁力 / ed2k 任务指定文件名。
- 浏览器设置了「下载前询问每个文件的保存位置」时，确认窗口可能与系统保存框同时出现。

## 工作原理

扩展使用你在浏览器中的懒猫登录 Cookie，直接调用 `https://downloader.<微服名称>.heiyu.space/api/*`：

- `POST /api/tasks` 创建任务（普通文件可带 `filename`；视频为 `type: "video"` + `format`）
- `GET /api/tasks`、`POST /api/tasks/{id}/pause|resume|retry`、`DELETE /api/tasks/{id}`
- `POST /api/extension/{x|bilibili|youtube}/tasks` 携带对应站点 Cookie

下载器会拒绝跨站写入请求。浏览器扩展发出的请求本身带 `Sec-Fetch-Site: none`；扩展通过 `declarativeNetRequest`
**只对自己发出、且目标为 `downloader.*.heiyu.space` 的请求**移除 `Origin` 头，因此下载器将其视为用户本人的操作。
网页无法利用该规则（规则限定 `initiatorDomains` 为扩展自身）。

扩展不收集、不上传任何数据；所有请求只发往你自己的微服。

## 开发

```bash
npm install                        # 仅测试需要（playwright-core）
CHROME_PATH=/path/to/chromium npm test   # 在 Chromium 中加载扩展，对 mock 下载器做端到端测试
npm run pack                       # 生成 dist/lazycat-downloader-extension-<版本>.zip
```

目录：`background.js`（Service Worker：接管下载、嗅探、右键菜单）、`content.js`（浮动按钮、提示）、`lib/api.js`（下载器 API）、`pages/`（面板、设置、确认窗口、批量页面）。

---

## English

An IDM/NDM-style Chrome extension that sends browser downloads, sniffed videos and magnet/ed2k links to the
**LazyCat downloader** app running on your LazyCat microserver (`https://downloader.<box>.heiyu.space`).
Works in plain Chrome/Edge — no LazyCat AI browser required. Unofficial community project.

Install: download the zip from Releases → unzip → `chrome://extensions` → Developer mode → *Load unpacked* →
enter your box name in the options page and click *Test connection*.

## License

[MIT](LICENSE)
