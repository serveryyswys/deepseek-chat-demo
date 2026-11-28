# DeepSeek Chat Demo

基于 [DeepSeek 官方 chat-demo](https://github.com/deepseek-ai/chat-demo) 修改的静态聊天站：界面以 chat.deepseek.com 为参照重做，并补上了一批官方项目里没有的功能。

整个应用是纯静态页面，没有自己的后端，浏览器直接请求配置好的 API 服务；也可以直接双击 `index.html` 离线使用。

在线体验：<https://deepseek.xclcs.top/>

下载免构建版本：[Releases](https://github.com/serveryyswys/deepseek-chat-demo/releases/latest) 里的压缩包，解压后双击 `index.html` 即可，第一次使用先在设置里填 API Key。

## 更接近官网的部分

官方 chat-demo 是一个功能演示，界面比较朴素；本项目的重点是把官网的观感和交互搬回来：

- **整体布局与视觉**：侧栏、输入框、消息区、设置面板的排布、留白、圆角、配色、图标和过渡动画都对照官网重做，深色与浅色两套主题保持一致。
- **输入框**：右下角直接显示当前模型与推理等级，点开是官网样式的模型选择器和推理强度滑条；附件、语音、发送/停止按钮的位置和状态与官网一致。
- **消息区**：思考过程与正文严格分开，思考块单独折叠与展开，不混进回答正文；工具调用、文件、搜索结果都以独立卡片呈现，而不是塞在文字流里。
- **回答操作栏**：复制、重新生成、切换版本、朗读等按钮按官网的顺序和图标排列，切换历史版本时不打断阅读位置。
- **内容渲染**：Markdown、代码高亮与复制、KaTeX 公式、Mermaid 图表、表格、链接预览，以及图片点击放大、文本附件预览。
- **会话列表**：分组、重命名、删除、置顶，以及移动端抽屉式侧栏。

## 相对官方新增的功能

以下功能都在「设置 → 扩展功能」里单独开关，默认全部关闭，按需启用。

| 功能 | 说明 |
| --- | --- |
| 会话多选与批量管理 | 列表顶部一个勾选入口，进入选择态后可批量置顶、取消置顶、删除；右键单条会话可重命名、置顶、多选、删除 |
| 置顶分组 | 置顶的会话单独成组，排在列表最前面 |
| 在新对话中分支 | 每条回答的操作栏提供分支按钮，把当前会话复制到新对话，保留重新生成和编辑后发送产生的全部版本，标题加「 -分支」 |
| AI 光标 | 允许模型删改自己写过的句子、把光标移回前文续写，正文按修改实时重排；光标动画与流式输出同一条时间线，历史消息不重播 |
| 输出速率 | 限制正文的展示速度（跟随模型 / 慢 / 适中 / 快），模型仍按原速生成，长回答结束时自动补全 |
| 思考过程翻译 | 把展开的思考内容翻译成界面语言，支持 Google 与 Bing，可随时切回原文 |
| 动态获取官方模型 | 模型列表改为从 `/models` 接口读取，读取失败回退内置列表 |
| 猜你想问 | 回答结束后用最近几轮对话生成三个可能的追问 |
| 精细阅读 | 给模型提供 `read_file`、`grep` 工具，超长文件由模型自行分段读取，避免一次性截断 |
| 子代理派遣 | 主代理可按需派遣子代理拆分步骤、并行调研、独立核查，支持递归和限定文件范围 |
| 余额与额度提示 | 输入框上方提示余额不足，以及当日防沉迷额度用完后的恢复时间 |
| 关于页版本信息 | 显示版本号、构建所用的提交号与日期，构建时从 git 读取，源码包可用环境变量覆盖 |

## 自己构建

需要 Node.js 22.12 及以上。项目不使用 pnpm，直接用 npm 即可：

```sh
npm install
npm run dev     # http://localhost:8090
```

生成静态产物：

```sh
npm run build   # 输出到 dist/
```

`dist/` 可以直接丢到任意静态服务器，也可以直接打开 `dist/index.html`（此时浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求）。

「关于」页的提交号按以下优先级取值，所以 clone 后自己构建时显示的一定是你本地这份代码的提交：

1. 环境变量 `SOURCE_COMMIT` / `SOURCE_DATE`；
2. 当前目录的 git HEAD；
3. `package.json` 里可选的 `commit` / `commitDate` 字段。

源码压缩包没有 `.git`，想显示准确提交号可以这样构建：

```sh
SOURCE_COMMIT=$(git rev-parse --short HEAD) npm run build
```

其他命令：

| 命令 | 用途 |
| --- | --- |
| `npm run type` | TypeScript 类型检查 |
| `npm run lint` | oxlint 检查 |
| `npm run format` | oxfmt 格式化 |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求会用到搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入的自建服务需要支持相应能力，附件实际支持的格式以服务端校验为准。

## 数据

API Key 和设置保存在浏览器 localStorage，会话及附件原件保存在 IndexedDB，本地数据按浏览器用户配置和站点源（origin）隔离。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换全部本地会话和附件；导出包含会话与本地可用的图片原件，不包含 API Key、设置或非图片附件原件。

设置 → 数据管理 → 删除所有对话，会在确认后清空全部本地会话、附件原件和未发送的草稿。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 目录

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储、光标与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

## 致谢与许可证

本项目基于 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）修改，保留上游的版权声明；参考过的其他开源项目列在 [NOTICE](NOTICE) 与「关于」页。

以 [MIT](LICENSE) 发布，`Copyright (c) 2026 serveryyswys`。许可证与 NOTICE 会随构建复制到 `dist/LICENSE`、`dist/NOTICE` 和 `dist/static/license.txt`，分发时请一并保留；第三方依赖遵循各自的许可证。
