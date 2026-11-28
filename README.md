# DeepSeek Chat Demo

本仓库 fork 自 DeepSeek 官方 [chat-demo](https://github.com/deepseek-ai/chat-demo) v0.1.4，代码同源，界面就直接来自官方，配色、布局、组件没有重做。改动集中在两处：对照官网补上的细节，以及官方没有的扩展功能。

整个应用是纯静态页面，没有自己的后端，浏览器直接请求配置好的 API 服务；也可以直接双击 `index.html` 离线使用。

在线体验：<https://deepseek.xclcs.top/>

免构建版本在 [Releases](https://github.com/serveryyswys/deepseek-chat-demo/releases/latest) 里，解压后双击 `index.html` 即可，第一次使用先在设置里填 API Key。

## 官方 chat-demo 原有

多会话与时间分组、重命名与删除、编辑提问、重新生成、版本切换、深度思考与智能搜索（含可折叠的思考标题和搜索 / 浏览 / 查找步骤行）、Markdown 与代码高亮、KaTeX、Mermaid、附件上传与语音、朗读、中英文与深浅色主题、历史导入导出。这些原样保留。

## 对照官网补充

- **会话搜索**：搜索全部会话的标题与正文，结果带命中片段，点一下跳到对应消息。
- **多选与批量操作**：列表顶部右侧一个入口进入选择态，可批量置顶、取消置顶、删除。
- **右键菜单**：单条会话右键可重命名、置顶、取消置顶、多选、删除。
- **置顶分组**：置顶的会话单独成组，排在列表最前。
- **本轮消耗**：回答下方按钮点开，显示本轮输入/输出 token、缓存命中、单价、金额与上下文占用。
- **消息跳转栏**：右侧显示当前阅读位置，可直接跳到某条消息。
- **回到底部**：向上翻阅后出现，一键回到最新消息。
- **图片灯箱**：正文与消息里的图片点开是大图预览，可左右切换。
- **文本附件预览**：代码、文本类附件在右侧面板打开，不强制下载。
- **粘贴长文本**：超长粘贴自动转成文本附件，之后可"粘贴原文至输入框"还原。
- **编辑时保留附件**：编辑已发送的提问时，原附件会带进编辑框，可增删后再发送。

## 扩展功能

### 设置 → 扩展功能

这一组全部是额外加的，默认关闭，彼此独立：第一项只控制输入框里的模型选择器，不影响其他开关。

| 功能 | 说明 |
| --- | --- |
| 模型与推理等级 | 开启后输入框右下角显示当前模型与推理等级，可切换模型、拖动滑条调整推理强度 |
| 动态获取官方模型 | 模型列表改为从 `/models` 接口读取，需先在数据管理里填 API Key，失败时回退内置列表 |
| 思考过程翻译 | 把展开的思考内容机器翻译为界面语言，可在 Google / Bing 之间切换，并能切回原文 |
| 猜你想问 | 回答结束后用最近几轮对话生成三个可能追问的问题，每次会额外调用一次模型 |
| 精细阅读 | 给模型提供 `read_file`、`grep` 工具，超长文件由模型自行分段读取；开启思考时用原生工具，关闭思考时改用文本指令 |
| 子代理派遣 | 主代理可派遣子代理分步处理任务，支持并行调研、独立核查、递归派遣和限定文件范围，递归深度可调 |
| AI 光标 | 允许模型删改自己写过的句子、把光标移回前文续写，正文按修改实时重排 |
| 创建分支按钮 | 回答操作栏提供「在新对话中分支」，复制出保留全部版本的新会话，标题加「 -分支」 |
| 调整模型参数 | 开启后在设置里出现「模型参数」页，可自定义采样、输出、停止词与提示词 |

这一组全部默认关闭，需要哪项就在设置里单独打开。

## 模型参数

设置 → 扩展功能 → 「调整模型参数」打开后，设置里多出一个「模型参数」页；关掉后该页与其中的参数一起隐藏。

- **不受总开关**：自定义提示词（追加在默认系统提示词之后，仅作用于主对话）、内容安全审核。
- **受总开关**：「启用自定义模型参数」关闭时，下列参数置灰且不随请求发送，全部按服务端默认。

| 参数 | 字段 | 范围 |
| --- | --- | --- |
| 温度 | `temperature` | 0–2，思考模式下不生效 |
| 核采样 | `top_p` | 0–1，一般与温度只调一项 |
| 最大输出 | `max_tokens` | 1–393216 tokens |
| 停止词 | `stop_sequences` | 每行一个 |

每项都有独立开关：关掉单项即不发送该字段。请求仍走 `POST /anthropic/v1/messages` 且始终为流式，
字段名按该接口（而非 Chat Completions）命名。

### 扩展之外

- **余额提示**：每 20 秒请求一次 `GET /user/balance`，余额不足时在输入框上方提示，并把欢迎语换成提示文案。
- **内容安全审核**：一个开关，开启时请求带 `safety_check: { level: 'high' }`，关闭时不带该字段；
  没打开「调整模型参数」时在通用设置，打开后移到「模型参数」页。
- **工具调用与附件读取状态**：扩展功能触发的读文件、检索、子代理会以独立行展示；等首个事件时显示「正在查看文本 / 正在分析图片」。
- **关于分区**：显示版本号、构建提交与日期，构建时从 git 读取。
- **站点标题**：构建时读 `SITE_TITLE` 写入页面 `<title>`。

## 官网限制做成了可配置

官网这几项是服务端强制的，本项目做成了本地可调的设置，放在「设置 → 通用设置」：

- 输出速率：限制正文在页面上的展示速度，模型仍按原速生成。
- 重新生成次数限制：对应官网的 `regenerate_quota`，默认 5 次。
- 修改频率限制：单位时间内最多修改输入或重新生成几次。
- 防沉迷：当日消费金额上限，达到后当天不再请求，次日 01:00 恢复。

这些只在前端生效，不会改变服务端的限制策略。

## 自己构建

需要 Node.js 22.12 及以上，不需要 pnpm：

```sh
npm install
npm run dev     # http://localhost:8090
```

生成静态产物：

```sh
npm run build   # 输出到 dist/
```

`dist/` 可以直接放到任意静态服务器，也可以直接打开 `dist/index.html`（此时浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求）。

「关于」页的提交号按以下顺序取值，所以 clone 后自己构建时显示的一定是你本地这份代码的提交：

1. 环境变量 `SOURCE_COMMIT` / `SOURCE_DATE`；
2. 当前目录的 git HEAD；
3. `package.json` 里可选的 `commit` / `commitDate`。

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

项目基于以下 MIT 开源项目，保留各自的版权声明，完整内容见 [NOTICE](NOTICE) 与「关于」页：

- [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)：基础项目，本仓库自 v0.1.4 起修改。
- [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider)：推理强度滑条的几何、配色与星尘效果。
- [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)：思考过程翻译的匿名翻译协议与分段策略，参考 `dsh-experimental-translator` 与 `dsh-experimental-client-ui-cot-translation`（v0.2.1-alpha.2）。

以 [MIT](LICENSE) 发布，`Copyright (c) 2026 serveryyswys`。许可证与 NOTICE 会随构建复制到 `dist/LICENSE`、`dist/NOTICE` 和 `dist/static/license.txt`，分发时请一并保留；第三方依赖遵循各自的许可证。
