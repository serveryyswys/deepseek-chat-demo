/**
 * 非思考模式的文本工具协议：服务端只允许客户端工具与 deepseek_web_search
 * 并开启思考时使用，因此关闭思考时改用普通对话轮次模拟读取。
 * 思考内容只认服务端 thinking 事件，不从正文里猜标签；协议要求模型不输出思考过程。
 */

/** 协议标签前缀：正文一旦出现它，后面的内容都不展示 */
const CALL_TAG = '<calltool'
/** 完整指令：<calltool name="工具名">{JSON 参数}</calltool> */
const CALL_BLOCK = /<calltool\s+name\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/calltool>/gi
/** 兜底：只有开标签、没有闭标签（流式中断或模型漏写） */
const OPEN_TAG = /<calltool\s+name\s*=\s*["']([^"']+)["']\s*>([\s\S]*)$/i

/** 当前会话可用的客户端工具：有文本附件才能读文件，子代理与光标和附件无关 */
export type ToolProtocolOptions = {
  /** 标准 / 严格模式：联网检索做成客户端函数工具 */
  search: boolean
  /** 图片检索：按「图片搜索」指派的来源取网图直链 */
  imageSearch: boolean
  /** 没有检索接口的模型：改为读取已知链接 */
  fetch: boolean
  files: boolean
  subagents: boolean
  cursor: boolean
  images: boolean
  edits: boolean
  reads: boolean
  /** 模型可以主动查一次余额 */
  balance: boolean
}

/** 追加到 system 末尾的协议说明，只列出当前可用的工具 */
export const buildToolProtocol = ({
  search,
  imageSearch,
  fetch,
  files,
  subagents,
  cursor,
  images,
  edits,
  reads,
  balance,
}: ToolProtocolOptions): string => {
  const names = [
    search ? 'web_search' : '',
    imageSearch ? 'image_search' : '',
    fetch ? 'webfetch' : '',
    files ? 'read_file、grep' : '',
    subagents ? 'dispatch_subagent' : '',
    cursor ? 'cursor' : '',
    images ? 'generate_image' : '',
    edits ? 'edit_image' : '',
    reads ? 'read' : '',
    balance ? 'query_balance' : '',
  ]
  const calls: string[] = []
  if (search) {
    calls.push('<calltool name="web_search">{"query":"检索关键词"}</calltool>')
  }
  if (imageSearch) {
    calls.push('<calltool name="image_search">{"query":"想找的画面"}</calltool>')
  }
  if (fetch) {
    calls.push('<calltool name="webfetch">{"url":"https://example.com/page"}</calltool>')
  }
  if (files) {
    calls.push(
      '<calltool name="read_file">{"file":"文件名","start_line":1,"end_line":400}</calltool>',
      '<calltool name="grep">{"pattern":"正则表达式","file":"文件名"}</calltool>'
    )
  }
  if (subagents) {
    calls.push(
      files
        ? '<calltool name="dispatch_subagent">{"task":"子任务说明","files":["文件名1","文件名2"]}</calltool>'
        : '<calltool name="dispatch_subagent">{"task":"子任务说明"}</calltool>'
    )
  }
  if (images) {
    calls.push(
      '<calltool name="generate_image">{"prompt":"图片描述","size":"1024x1024","count":1}</calltool>'
    )
  }
  if (reads) {
    calls.push('<calltool name="read">{"file":"附件名或附件 id"}</calltool>')
  }
  if (balance) {
    calls.push('<calltool name="query_balance">{}</calltool>')
  }
  if (edits) {
    calls.push(
      '<calltool name="edit_image">{"prompt":"把这张图改成水彩风格","images":["图片文件名"],"size":"1024x1024"}</calltool>'
    )
  }
  if (cursor) {
    calls.push(
      '<calltool name="cursor">{"mode":"add","pre":"光标前的句子","next":"光标后的句子"}</calltool>',
      '<calltool name="cursor">{"mode":"reset"}</calltool>',
      '<calltool name="cursor">{"mode":"del","target":"要删除的原句"}</calltool>',
      '<calltool name="cursor">{"mode":"cover","target":"要替换的原句","replacement":"替换后的句子"}</calltool>'
    )
  }
  const capability = [
    search
      ? 'web_search 由客户端执行检索并返回网页标题、链接与摘要；需要外部事实、时效信息时先检索再回答，不要编造来源。'
      : '',
    imageSearch
      ? 'image_search 按关键词搜网图，返回图片直链；要真的看到某张图时再对它的图片地址调用 read，不要凭空描述图片。'
      : '',
    fetch
      ? 'webfetch 由客户端打开一个已知网址并返回正文；没有关键词检索能力，只能读用户给出的链接，不要假装检索。'
      : '',
    subagents
      ? '子代理可以独立完成多步任务，不局限于读文件：拆分步骤、并行调研、独立核查时都可以派遣。'
      : '',
    images
      ? 'generate_image 从零生成新图；edit_image 基于对话里已有的图片修改或图生图。两者结果都保存到本机，工具结果里的 Markdown 图片行要原样放进回答，不要改写路径。'
      : '',
    reads
      ? 'read 把对话里的图片放进上下文、把音频转写成文字；想确认刚生成的图或再修改时先调用它。'
      : '',
    balance
      ? 'query_balance 查当前模型提供商的余额与是否可用；用户问余额、还能用多久、该不该充值时先调用它，再回答。'
      : '',
    cursor
      ? [
          'cursor 用来回改自己刚写的内容：add 把插入点移到 pre 与 next 之间，之后写的字会插到那里；reset 回到文末；del 删掉 target；cover 把 target 换成 replacement。target 必须与正文一字不差，不要重写全文。',
          'cursor 只能改正文：工具调用指令与工具返回结果不属于正文，不能作为 target，也不要试图修改它们。',
          '光标被移动后仍可以调用工具，工具行和结果会出现在光标处，之后的内容继续接着写。',
        ].join('\n')
      : '',
  ]
    .filter(Boolean)
    .join('\n')
  const params = [
    search ? 'web_search 支持 query（检索关键词）' : '',
    imageSearch ? 'image_search 支持 query（想找的画面）' : '',
    fetch ? 'webfetch 支持 url（完整网址，必须带 http:// 或 https://）' : '',
    files ? 'read_file 支持 file、start_line、end_line、start_char' : '',
    files ? 'grep 支持 pattern、file、max_results' : '',
    subagents
      ? `dispatch_subagent 支持 task${files ? '、files（留空表示使用全部附件）' : '（当前没有附件，不要传 files）'}`
      : '',
    images ? 'generate_image 支持 prompt、size、count' : '',
    edits
      ? 'edit_image 支持 prompt、images（必填，文件名或上一轮图片路径里的附件 id）、size、count'
      : '',
    reads ? 'read 支持 file（文件名或上一轮图片路径里的附件 id）' : '',
    cursor ? 'cursor 支持 mode、pre、next、anchor、target、replacement' : '',
  ].filter(Boolean)
  return `你有客户端工具：${names.filter(Boolean).join('、')}。
这些工具由用户浏览器执行，不需要服务端声明，因此不要说没有工具或没有权限；用户问起时直接按下面的格式调用。
${capability}
需要时单独输出一行指令，不要解释，也不要放进代码块：
${calls.join('\n')}
参数是 JSON 对象：${params.join('；')}。

输出指令后本轮就结束，客户端会在下一轮用 <tool_result> 返回结果，拿到结果再回答。${
    files ? '文件很长时按结果末尾给出的参数继续读取。' : ''
  }
一次可以输出多条指令，也可以同时派遣多个子代理，等全部结果返回后再回答。用户只能看到 <calltool 之前的内容，指令本身不会展示。
${
  cursor
    ? '回答写完后必须用 <calltool name="cursor">{"mode":"reset"}</calltool> 把光标复位到文末，再输出结束语；不要停在光标移动的位置。'
    : ''
}
不要输出思考过程，也不要输出任何思考标签；不需要工具时直接回答。`
}

export type TextToolCall = {
  name:
    | 'web_search'
    | 'image_search'
    | 'webfetch'
    | 'read_file'
    | 'grep'
    | 'dispatch_subagent'
    | 'cursor'
    | 'generate_image'
    | 'edit_image'
    | 'read'
    | 'read_image'
    | 'query_balance'
  input: Record<string, string>
  raw: string
}

const TOOL_NAMES = new Set([
  'web_search',
  'image_search',
  'webfetch',
  'read_file',
  'grep',
  'dispatch_subagent',
  'cursor',
  'generate_image',
  'edit_image',
  'read',
  'read_image',
  'query_balance',
])

/** JSON 参数转成统一的字符串表；数组（如 files）用逗号连接 */
const toStrings = (input: unknown): Record<string, string> => {
  if (!input || typeof input !== 'object') {
    return {}
  }
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number') {
      result[key] = String(value)
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) => String(item)).join(',')
    }
  }
  return result
}

/** 解析 JSON 参数；解析失败（流式中断的残缺指令）返回 null，跳过该指令 */
const readJsonBody = (body: string): Record<string, string> | null => {
  const raw = body
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim()
  if (!raw) {
    return null
  }
  try {
    return toStrings(JSON.parse(raw))
  } catch {
    return null
  }
}

/** 从模型正文中解析 <calltool> 指令 */
export const parseTextToolCalls = (text: string): TextToolCall[] => {
  const calls: TextToolCall[] = []
  for (const match of text.matchAll(CALL_BLOCK)) {
    const name = match[1].toLowerCase()
    if (!TOOL_NAMES.has(name)) {
      continue
    }
    const input = readJsonBody(match[2])
    if (!input) {
      continue
    }
    calls.push({ name: name as TextToolCall['name'], input, raw: match[0] })
  }
  if (calls.length === 0) {
    // 没有闭合标签时按开标签截取，避免流式中断后整条指令被当成正文
    const match = OPEN_TAG.exec(text)
    const name = match?.[1].toLowerCase()
    const input = match ? readJsonBody(match[2]) : null
    if (match && name && TOOL_NAMES.has(name) && input) {
      calls.push({ name: name as TextToolCall['name'], input, raw: match[0] })
    }
  }
  return calls
}

/** 截断点前若留下未闭合的代码围栏（模型常把指令放进代码块），一并去掉 */
const dropOpenFence = (text: string): string => {
  const fences = text.match(/```/g)?.length ?? 0
  return fences % 2 === 1 ? text.slice(0, text.lastIndexOf('```')) : text
}

/**
 * 正文里一旦出现协议标签，其后的内容全部隐藏（含半截前缀），
 * 用于流式渲染时不等轮次结束就先挡住 XML。
 * 只有紧跟空白与 name= 的才当作指令，正文里解释标签本身不会被吞掉。
 */
export const hideToolCallXml = (text: string): string => {
  const lower = text.toLowerCase()
  let from = 0
  for (;;) {
    const at = lower.indexOf(CALL_TAG, from)
    if (at < 0) {
      break
    }
    const rest = lower.slice(at + CALL_TAG.length).replace(/^\s+/, '')
    // 流式中标签还没写完时 rest 为空，也按指令处理
    if (rest === '' || rest.startsWith('n')) {
      return dropOpenFence(text.slice(0, at))
    }
    from = at + CALL_TAG.length
  }
  // 末尾可能只写到 <call、<callt 等前缀，先隐藏避免闪烁
  const max = Math.min(CALL_TAG.length - 1, text.length)
  for (let length = max; length > 1; length -= 1) {
    if (lower.endsWith(CALL_TAG.slice(0, length))) {
      return dropOpenFence(text.slice(0, text.length - length))
    }
  }
  return text
}

/** 删除正文里的工具指令，避免展示给用户或回传给模型 */
export const stripTextToolCalls = (text: string): string =>
  dropOpenFence(hideToolCallXml(text.replace(CALL_BLOCK, '')))
    // 指令原本包在代码块里时，删除后只剩一对空围栏
    .replace(/```[a-z]*\n?\s*```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** 工具结果按固定格式回传给模型 */
export const formatToolResults = (results: string[]): string =>
  `<tool_result>\n${results.join('\n\n')}\n</tool_result>`

/** 模型否认自己具备读取能力的典型说法，且要提到附件/文件，避免误判“无法访问互联网” */
const DENIAL =
  /无法(读取|访问|查看|打开|获取)|不能(读取|访问|查看|打开)|看不到(附件|文件|内容)|没有(读取|访问)[^。\n]{0,6}(文件|附件|权限)|无法直接[^。\n]{0,6}(读取|访问)/

export const deniesToolAbility = (text: string) => /附件|文件|上传/.test(text) && DENIAL.test(text)
