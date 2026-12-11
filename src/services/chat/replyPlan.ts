import type { ChatModel, CreateMessageRequest, EffortLevel, MessageParam } from '../api/types.js'
import {
  customPromptSuffix,
  isChatModel,
  modelParams,
  safetyCheckParam,
  useSettings,
  type SearchMode,
} from '../settings.js'
import { activeModel, useSpectrum } from '../spectrum/store.js'
import { searchCanImage, searchCanQuery, searchFor } from '../spectrum/search.js'
import type { ModelPricing, Protocol, ProviderConfig } from '../spectrum/types.js'
import { FILE_TOOLS, subagentTool } from './fileTools.js'
import { EDIT_TOOL, IMAGE_TOOL, READ_TOOL, imageGenReady } from './imageGen.js'
import { buildToolProtocol } from './textAgent.js'
import { createIdentityPrompt } from './latestReminder.js'
import { modelName } from '../models.js'
import { CARD_ICON_HINT } from '../markdown/cardSpec.js'
import type { AssistantMessage, FileAttachment } from './types.js'
import { WEB_SEARCH_TOOL, IMAGE_SEARCH_TOOL } from './webSearch.js'
import { BALANCE_TOOL } from './balanceTool.js'

type Settings = ReturnType<typeof useSettings.getState>

/** deepseek-flash 同时支持深度思考与图片输入；也是唯一支持服务端工具的模型 */
export const MODEL: ChatModel = 'deepseek-flash'
/** 所有生成请求统一携带的助手身份说明 */
export const SYSTEM_PROMPT = '该助手为DeepSeek，由深度求索公司创造。'
/** 趣味项开启时替换身份说明 */
const CLAUDE_SYSTEM_PROMPT = '该助手为 Claude，由 Anthropic 开发。'

/** 严格模式要求本轮至少检索一次，客户端据此追加要求并校验结果 */
const SEARCH_STRICT_PROMPT =
  '本轮必须先完成一次联网检索：调用 web_search 工具（关闭深度思考时输出 <calltool name="web_search">{"query":"关键词"}</calltool>）拿到结果，再给出回答。'
const SEARCH_STANDARD_PROMPT =
  '需要外部事实、时效信息或来源时，调用 web_search 工具检索后再回答，不要凭记忆编造来源。'
/** 客户端工具存在时服务端一定会带回搜索工具，关闭搜索模式时用提示压住它 */
const SEARCH_SUPPRESSED_PROMPT =
  '本轮不要使用联网搜索工具；用户消息里的链接可以用 deepseek_read_url 阅读。'
/** 非原生协议没有检索接口：开启搜索时只保留读取已知链接 */
const FETCH_PROMPT =
  '当前模型没有联网检索接口：需要外部信息时，用户消息里给出了链接就用 webfetch 读取正文；没有链接时直接说明无法检索，不要编造来源。'
const FETCH_STRICT_PROMPT =
  '当前模型没有联网检索接口：本轮若用户消息里给出了链接，必须先读取链接正文再回答；没有链接时直接说明无法检索。'

/** 扩展功能「挡板」：让模型用 !内容! 包住需要点一下才显示的内容 */
const SPOILER_PROMPT =
  '需要让用户先遮住、点开再看的内容（答案、剧透、关键结论）用 !内容! 包起来：写在同一行内，内容里不要再用感叹号，也不要嵌套。'
/** 扩展功能「服务卡片」：一行一张 <card>，body 是 JSON */
const CARD_PROMPT = `需要展示时间、位置、天气、比分、指标这类结构化信息时，另起一行只放一张卡片，三种写法：
时间卡：<card>{"type":"time","value":"17:38","subtitle":"Tokyo, Japan (JST)","note":"今天，+1hr"}</card>
位置卡：<card>{"type":"location","title":"加利福尼亚州附近","address":"美国加利福尼亚州","coords":"37.77, -122.42"}</card>
余额卡：<card>{"type":"balance","title":"DeepSeek","amount":"12.34","currency":"CNY","status":"ok","note":"今日已用 0.42"}</card>
其它卡：<card>{"icon":"sun","title":"深圳 · 晴","subtitle":"体感 28℃","items":[{"label":"温度","value":"26℃"},{"label":"湿度","value":"62%"}],"footer":"14:03 更新"}</card>
规则：整张卡片写在一行；body 必须是合法 JSON，不要注释与尾逗号；时间卡必须有 value（24 小时制 HH:MM），title 可选，note 写时差或日期提示；位置卡必须有 title，地址与坐标知道才写，不画地图也不编造坐标；余额卡的 amount 原样照抄 query_balance 给的金额，不要换算或四舍五入，status 用 ok 或 low；其它卡 title 必填，items 最多 6 条；icon 只能取这些名字：${CARD_ICON_HINT}；卡片之外照常写说明，不要解释这段 XML。`

/**
 * 本轮可以在客户端执行的本地工具。
 * 声明给服务端的工具与文本协议里列出的工具都由这份判断派生，避免两处开关走偏。
 */
export type LocalTools = {
  /** read_file、grep */
  files: boolean
  subagents: boolean
  /** generate_image */
  images: boolean
  /** edit_image */
  edits: boolean
  /** read（图片 / 音频 / 文本） */
  reads: boolean
  /** 思考模式下的 web_search 函数工具 */
  search: boolean
  /** image_search：按关键词取网图直链 */
  imageSearch: boolean
  /** 非原生模型：读取已知链接的正文，替代检索 */
  fetch: boolean
  /** 模型主动查询当前提供商的余额 */
  balance: boolean
}

/** 模型谱选中的提供商：非空时这一轮按它的协议发请求 */
export type SpectrumTarget = {
  provider: ProviderConfig
  apiKey: string
  modelId: string
  protocol: Protocol
  params: Record<string, unknown>
  maxThinking: number
  /** 展示名，界面上替代内置模型名 */
  name: string
  /** 该模型的用量模板与上下文窗口，回答里存快照 */
  pricing: ModelPricing
  contextSize: number
  /** 单次请求最多输出（token），0 表示用接口默认 */
  maxOutput: number
  /** DeepSeek 原生接口：决定服务端工具、标题与安全审核 */
  native: boolean
  /** 原生模型是否带内容安全审核 */
  safety: boolean
  /** 趣味项：让模型以 Claude 的身份回答 */
  roleplay?: 'claude'
}

export type ReplyPlan = {
  model: ChatModel
  /** 模型谱目标；为 null 时走内置 DeepSeek 接口 */
  target: SpectrumTarget | null
  thinking: boolean
  /** 模型支持服务端工具调用与自动标题 */
  supportsTools: boolean
  /** 本轮需要客户端执行工具，决定是否预留工具往返消息 */
  toolMode: boolean
  /** 关闭思考时改用文本协议模拟函数工具 */
  textAgent: boolean
  searchMode: SearchMode
  local: LocalTools
  /** 文本协议里的检索工具（与 local.search 分开：原生与文本只启用其一） */
  searchViaText: boolean
  /** 用本轮消息组装完整请求：模型、系统提示、工具与采样参数只在这里决定 */
  buildRequest: (messages: MessageParam[], withTitle: boolean) => CreateMessageRequest
}

export type ReplyPlanInput = {
  settings: Settings
  /** 回复创建时的快照：重新生成沿用当时的模型与思考 */
  initial: AssistantMessage
  /** 本轮可用的文本附件（已按附件类型收集） */
  toolFiles: FileAttachment[]
  /** 服务端拒绝过客户端工具，本轮降级 */
  fineReadingFailed: boolean
  /** 服务端拒绝过 reasoning_effort，本轮及之后不再携带 */
  effortUnsupported: boolean
}

/** 扩展关闭时保持原语义：输入框的智能搜索开关决定是否声明搜索工具 */
export const resolveSearchMode = (settings: Settings): SearchMode => {
  if (settings.betterSearchEnabled) {
    return settings.searchMode
  }
  return settings.search ? 'smart' : 'off'
}

/**
 * 原生工具声明：客户端工具只能与 deepseek_web_search 一起声明，且必须开启思考。
 * 没有客户端工具时只带阅读链接，搜索开关决定是否再加服务端搜索。
 */
const declaredTools = (
  search: boolean,
  webSearch: boolean,
  imageSearch: boolean,
  files: boolean,
  subagents: boolean,
  images: boolean,
  edits: boolean,
  reads: boolean,
  balance: boolean,
  subagentModels: string[] = []
): NonNullable<CreateMessageRequest['tools']> => {
  if (files || subagents || images || edits || reads || webSearch || imageSearch || balance) {
    return [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      ...(webSearch ? [{ ...WEB_SEARCH_TOOL }] : []),
      ...(imageSearch ? [{ ...IMAGE_SEARCH_TOOL }] : []),
      ...(files ? FILE_TOOLS.map((tool) => ({ ...tool })) : []),
      ...(subagents ? [{ ...subagentTool(subagentModels) }] : []),
      ...(images ? [{ ...IMAGE_TOOL }] : []),
      ...(edits ? [{ ...EDIT_TOOL }] : []),
      ...(reads ? [{ ...READ_TOOL }] : []),
      ...(balance ? [{ ...BALANCE_TOOL }] : []),
    ]
  }
  const tools: NonNullable<CreateMessageRequest['tools']> = [
    { type: 'deepseek_read_url', name: 'deepseek_read_url' },
  ]
  if (search) {
    tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  }
  return tools
}

/**
 * 一条回复的请求方案：模型、思考、搜索模式、工具声明与系统提示都在这里一次算清。
 * 以后要按开关整体切换运行方式（例如换模型族、换工具集）时，改这里即可，不必再翻 store。
 */
/** 模型谱由 AI 决定子代理模型时，把可选模型列进派遣工具，便于模型自己挑 */
const subagentChoice = (settings: Settings): string[] =>
  settings.spectrumEnabled && settings.subagentModelMode === 'ai'
    ? useSpectrum
        .getState()
        .models.filter((model) => model.enabled)
        .map((model) => `${model.name}（${model.id}）`)
    : []

export const planReply = ({
  settings,
  initial,
  toolFiles,
  fineReadingFailed,
  effortUnsupported,
}: ReplyPlanInput): ReplyPlan => {
  // 扩展关闭时回到官方原设定；推理等级同理，关闭扩展或关闭深度思考都不携带该字段
  // 旧会话里可能存着模型谱的模型名（如 claude-*），内置接口只认内置模型
  const snapshot = isChatModel(initial.model) ? initial.model : undefined
  const model: ChatModel = settings.extensionsEnabled ? (snapshot ?? settings.model) : MODEL
  // 模型谱：选中模型时按它的提供商与协议发请求
  const active = settings.spectrumEnabled ? activeModel() : null
  const target: SpectrumTarget | null = active
    ? {
        provider: active.provider,
        apiKey: active.apiKey,
        modelId: active.model.modelId,
        protocol: active.provider.protocol,
        params: active.model.params,
        maxThinking: active.model.maxThinking,
        name: active.model.name,
        pricing: active.model.pricing,
        contextSize: active.model.contextSize,
        maxOutput: active.model.maxOutput,
        native: active.model.native,
        safety: active.model.safety,
        roleplay: active.model.roleplay,
      }
    : null
  // 原生模式：模型谱里勾了「启用原生功能」的 DeepSeek 模型，或未启用模型谱时的内置接口
  const native = target ? target.native : true
  const thinking = native ? (initial.thinking ?? false) : false
  // 思考等级按各模型声明的最高等级截断：0 表示该模型不带思考参数
  const levels: EffortLevel[] = ['off', 'low', 'high', 'max']
  const cap = target ? target.maxThinking : 3
  const wanted: EffortLevel =
    settings.extensionsEnabled && initial.thinking && !effortUnsupported ? settings.effort : 'off'
  const effort: EffortLevel = native ? wanted : levels[Math.min(levels.indexOf(wanted), cap)]
  const supportsTools = native
  const searchMode = resolveSearchMode(settings)
  const searchEnabled = searchMode !== 'off'
  // 搜索源：按用途取（复合配置），未配置时只有原生模型自带检索，其余模型只能读已知链接
  const searchSource = settings.spectrumEnabled ? searchFor('keyword') : null
  const fetchSource = settings.spectrumEnabled ? searchFor('fetch') : null
  const keywordSearch = searchSource ? searchCanQuery() : native
  // 原生模型加 DeepSeek 源（或未配置）走服务端检索，其余情况交给客户端工具
  const serverSearch =
    native && searchEnabled && (!searchSource || searchSource.entry.provider === 'deepseek')
  // 标准 / 严格：搜索做成客户端函数工具，思考模式走原生工具、关闭思考走文本协议
  const clientSearch =
    keywordSearch &&
    searchEnabled &&
    (native ? searchMode === 'standard' || searchMode === 'strict' || !serverSearch : true)
  const searchViaText = clientSearch && !thinking
  // 图片搜索：指派到有图片接口的来源时才提供，取回的是图片直链
  const imageSearch = searchEnabled && settings.spectrumEnabled && searchCanImage()
  // 读取已知链接：配置了搜索源，或非原生模型没有检索接口时的兜底
  const webFetch = searchEnabled && (fetchSource !== null || !native)

  // 文本附件用 read_file / grep 读取，任何协议都成立
  const files = !fineReadingFailed && settings.fineReadingEnabled && toolFiles.length > 0
  // 子代理与附件无关：没有文件也能拆分任务、独立调研，只要是思考模式
  const subagents = !fineReadingFailed && settings.subagentsEnabled && native && thinking
  // 图片生成与查看依赖文件引用，只有原生协议能放回上下文
  const images = native && imageGenReady(settings)
  // 编辑是独立工具：只有开启「支持编辑接口」时才提供，由模型决定生成还是编辑
  const edits = images && settings.imageGenSupportsEdit
  // 查看图片：开启图片生成即可把已生成的图放进上下文
  const reads = native && settings.imageGenEnabled
  // 余额查询是否可用只由开关决定；声明函数工具时还要叠加思考模式
  const balance = settings.balanceToolEnabled
  const textAgent = native
    ? !thinking &&
      (searchViaText ||
        imageSearch ||
        files ||
        images ||
        edits ||
        reads ||
        balance ||
        ((settings.subagentsEnabled || settings.cursorEnabled) && !fineReadingFailed))
    : searchViaText || imageSearch || files || webFetch || balance
  const toolMode =
    files ||
    subagents ||
    balance ||
    textAgent ||
    (clientSearch && thinking) ||
    (imageSearch && thinking) ||
    ((images || edits || reads) && thinking)

  const local: LocalTools = {
    files,
    subagents,
    images,
    edits,
    reads,
    search: clientSearch,
    imageSearch,
    fetch: webFetch,
    balance,
  }

  // 搜索工具的约束：标准 / 严格要求模型走客户端函数工具，关闭时禁止联网搜索
  const clientToolsInThinking =
    (files && thinking) ||
    subagents ||
    ((images || edits || reads) && thinking) ||
    (clientSearch && thinking)
  const searchPrompt =
    !native && !keywordSearch
      ? searchMode === 'strict'
        ? FETCH_STRICT_PROMPT
        : searchEnabled
          ? FETCH_PROMPT
          : ''
      : searchMode === 'strict'
        ? SEARCH_STRICT_PROMPT
        : searchMode === 'standard'
          ? SEARCH_STANDARD_PROMPT
          : !searchEnabled && clientToolsInThinking
            ? SEARCH_SUPPRESSED_PROMPT
            : ''
  // 趣味项：只对 Anthropic 协议下的 DeepSeek 生效，内置接口按开关走
  const claudeRoleplay = target
    ? target.roleplay === 'claude' &&
      target.protocol === 'anthropic' &&
      (target.provider.presetId === 'deepseek' ||
        /(^|\.)deepseek\.com$/i.test(target.provider.baseUrl))
    : settings.claudeRoleplayEnabled
  // 自定义提示词追加在默认提示词之后，不受模型参数总开关影响
  const customPrompt = customPromptSuffix()
  const baseSystem = [claudeRoleplay ? CLAUDE_SYSTEM_PROMPT : SYSTEM_PROMPT, customPrompt]
    .filter(Boolean)
    .join('\n\n')
  // latest_reminder 只喂服务端，模型读不到，身份、时间与位置在提示词最前面再写一遍
  const identityPrompt = createIdentityPrompt(
    settings,
    claudeRoleplay
      ? 'Claude'
      : (target?.name ?? modelName(settings.extensionsEnabled ? model : MODEL))
  )
  const protocol = textAgent
    ? buildToolProtocol({
        search: searchViaText,
        imageSearch: imageSearch && !thinking,
        fetch: webFetch,
        files,
        subagents: native && settings.subagentsEnabled && !fineReadingFailed,
        cursor: settings.cursorEnabled && !fineReadingFailed,
        images,
        edits,
        reads,
        balance,
      })
    : ''
  // 挡板与服务卡片各自有开关，关着时不向模型提这套语法
  const extras = [
    settings.spoilerEnabled ? SPOILER_PROMPT : '',
    settings.cardEnabled ? CARD_PROMPT : '',
  ]
  const system = [identityPrompt, baseSystem, ...extras, protocol, searchPrompt]
    .filter(Boolean)
    .join('\n\n')
  const tools = supportsTools
    ? declaredTools(
        serverSearch,
        clientSearch && thinking,
        imageSearch && thinking,
        files && thinking,
        subagents,
        images && thinking,
        edits && thinking,
        reads && thinking,
        // 客户端工具只能和 deepseek_web_search 一起在思考模式下声明
        balance && thinking,
        subagentChoice(settings)
      )
    : null
  // 安全审核只对 DeepSeek 原生接口有意义；模型谱里按模型自己的开关决定
  const safety = native
    ? target
      ? target.safety
        ? safetyCheckParam()
        : undefined
      : safetyCheckParam()
    : undefined
  const params = {
    ...(effort === 'off' ? {} : { reasoning_effort: effort }),
    ...(safety ? { safety_check: safety } : {}),
    ...(target && target.maxOutput > 0 ? { max_tokens: target.maxOutput } : {}),
    // 模型谱接管后采样参数由各模型的自定义请求体负责，通用设置里的参数不再叠加
    ...(target ? {} : modelParams()),
  }

  return {
    model,
    target,
    thinking,
    supportsTools,
    toolMode,
    textAgent,
    searchMode,
    local,
    searchViaText,
    buildRequest: (messages, withTitle) => ({
      model,
      system,
      messages,
      thinking: { type: thinking ? 'enabled' : 'disabled' },
      ...params,
      ...(tools ? { tools } : {}),
      ...(supportsTools && withTitle ? { title: { enabled: true } } : {}),
    }),
  }
}
