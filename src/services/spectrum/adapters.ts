import { ApiError, request } from '../api/client.js'
import { FILES_BETA, carriesFile } from '../api/files.js'
import { readMessageEvent } from '../api/parseEvent.js'
import { readServerSentEvents } from '../api/sse.js'
import type {
  CreateMessageRequest,
  MessageParam,
  MessageStreamEvent,
  MessageUsage,
  OutputBlockStart,
  StopReason,
} from '../api/types.js'
import type { ProviderConfig } from './types.js'
import { anthropicHeader, bearerHeader } from './auth.js'
import { protocolParams } from './params.js'

/** 一轮对话实际要打的地址与凭据 */
export type Target = {
  provider: ProviderConfig
  apiKey: string
  modelId: string
  /** 自定义请求体参数，会覆盖根上的同名字段 */
  params?: Record<string, unknown>
  /** 最高思考等级，0 表示不带思考参数 */
  maxThinking?: number
}

const DEFAULT_MAX_TOKENS = 8192

/** 把块与增量的开关收在一处：各协议只管把文本、思考、工具调用推过来 */
const writer = () => {
  let index = -1
  let open: 'text' | 'thinking' | 'tool' | null = null
  const close = (): MessageStreamEvent[] => {
    if (open === null) {
      return []
    }
    open = null
    return [{ type: 'content_block_stop', index }]
  }
  const start = (
    block: OutputBlockStart,
    kind: 'text' | 'thinking' | 'tool'
  ): MessageStreamEvent[] => {
    const events = close()
    index += 1
    open = kind
    events.push({ type: 'content_block_start', index, content_block: block })
    return events
  }
  return {
    text(delta: string): MessageStreamEvent[] {
      const events = open === 'text' ? [] : start({ type: 'text', text: '' }, 'text')
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'text_delta', text: delta },
      })
      return events
    },
    thinking(delta: string): MessageStreamEvent[] {
      const events =
        open === 'thinking'
          ? []
          : start({ type: 'thinking', thinking: '', signature: '' }, 'thinking')
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'thinking_delta', thinking: delta },
      })
      return events
    },
    toolStart(id: string, name: string): MessageStreamEvent[] {
      return start({ type: 'tool_use', id, name, input: {} }, 'tool')
    },
    toolDelta(partial: string): MessageStreamEvent[] {
      if (open !== 'tool') {
        return []
      }
      return [
        {
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: partial },
        },
      ]
    },
    close,
    get isToolOpen(): boolean {
      return open === 'tool'
    },
  }
}

type BlockWriter = ReturnType<typeof writer>

/** 统一以 message_start / message_delta / message_stop 包住各协议的流 */
const finish = (
  usage: MessageUsage | null,
  stop: StopReason,
  blocks: BlockWriter
): MessageStreamEvent[] => [
  ...blocks.close(),
  {
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null },
    ...(usage ? { usage } : {}),
  },
  { type: 'message_stop' },
]

const newId = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`

const clip = (value: string, limit: number): string =>
  value.length > limit ? `${value.slice(0, limit)}…` : value

/** 只有 DeepSeek 的 Anthropic 兼容地址认识 Files API 的 beta 头，别家带上可能直接 400 */
const isDeepSeekAnthropic = (provider: ProviderConfig): boolean => {
  if (provider.presetId === 'deepseek') {
    return true
  }
  try {
    return /(^|\.)deepseek\.com$/i.test(new URL(provider.baseUrl).hostname)
  } catch {
    return false
  }
}

/** 非 Anthropic 协议拿不到 file_id，图片与文档按占位文本进入上下文 */
const flattenContent = (
  param: MessageParam
): { text: string; toolResults: { id: string; text: string }[] } => {
  if (typeof param.content === 'string') {
    return { text: param.content, toolResults: [] }
  }
  const parts: string[] = []
  const toolResults: { id: string; text: string }[] = []
  for (const block of param.content) {
    if (block.type === 'text') {
      parts.push(block.text)
    } else if (block.type === 'tool_result') {
      const text =
        typeof block.content === 'string'
          ? block.content
          : block.content.map((part) => (part.type === 'text' ? part.text : '[图片]')).join('\n')
      toolResults.push({ id: block.tool_use_id, text })
    } else if (block.type === 'image') {
      parts.push('[图片]')
    } else if (block.type === 'document') {
      parts.push('[附件]')
    }
  }
  return { text: parts.join('\n'), toolResults }
}

/** 助手历史消息：正文、思考与工具调用 */
const assistantParts = (
  param: Extract<MessageParam, { role: 'assistant' }>
): { text: string; calls: { id: string; name: string; input: unknown }[] } => {
  const texts: string[] = []
  const calls: { id: string; name: string; input: unknown }[] = []
  for (const block of param.content) {
    if (block.type === 'text') {
      texts.push(block.text)
    } else if (block.type === 'tool_use') {
      calls.push({ id: block.id, name: block.name, input: block.input })
    }
  }
  return { text: texts.join('\n'), calls }
}

// ---------- OpenAI Chat ----------

type ChatToolCall = {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

const toChatMessages = (body: CreateMessageRequest): unknown[] => {
  const messages: unknown[] = []
  if (body.system) {
    messages.push({ role: 'system', content: body.system })
  }
  for (const param of body.messages) {
    if (param.role === 'latest_reminder') {
      messages.push({ role: 'system', content: param.content })
      continue
    }
    if (param.role === 'user') {
      const { text, toolResults } = flattenContent(param)
      for (const result of toolResults) {
        messages.push({ role: 'tool', tool_call_id: result.id, content: result.text })
      }
      if (text) {
        messages.push({ role: 'user', content: text })
      }
      continue
    }
    const { text, calls } = assistantParts(param)
    messages.push({
      role: 'assistant',
      content: text || null,
      ...(calls.length > 0
        ? {
            tool_calls: calls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
            })),
          }
        : {}),
    })
  }
  return messages
}

const chatTools = (body: CreateMessageRequest) =>
  (body.tools ?? []).flatMap((tool) =>
    'input_schema' in tool
      ? [
          {
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.input_schema,
            },
          },
        ]
      : []
  )

async function* streamChat(target: Target, body: CreateMessageRequest, signal: AbortSignal) {
  const blocks = writer()
  const url = `${target.provider.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const tools = chatTools(body)
  const payload = {
    model: target.modelId,
    messages: toChatMessages(body),
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: body.max_tokens ?? DEFAULT_MAX_TOKENS,
    ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
    ...(body.top_p === undefined ? {} : { top_p: body.top_p }),
    ...(body.stop_sequences?.length ? { stop: body.stop_sequences } : {}),
    ...(body.reasoning_effort ? { reasoning_effort: body.reasoning_effort } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...protocolParams('openai-chat', target.params ?? {}),
  }
  const response = await request(url, {
    method: 'POST',
    headers: {
      ...bearerHeader(target.apiKey),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  })
  let usage: MessageUsage | null = null
  let stop: StopReason = 'end_turn'
  for await (const { data } of readServerSentEvents(response.body as ReadableStream, signal)) {
    if (data === '[DONE]') {
      break
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(data)
    } catch {
      continue
    }
    const choice = (
      chunk as { choices?: { delta?: Record<string, unknown>; finish_reason?: string }[] }
    ).choices?.[0]
    const raw = (chunk as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage
    if (raw) {
      usage = {
        input_tokens: raw.prompt_tokens ?? 0,
        output_tokens: raw.completion_tokens ?? 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      }
    }
    if (!choice) {
      continue
    }
    const delta = choice.delta ?? {}
    const reasoning = delta.reasoning_content ?? delta.reasoning
    if (typeof reasoning === 'string' && reasoning) {
      yield* blocks.thinking(reasoning)
    }
    if (typeof delta.content === 'string' && delta.content) {
      yield* blocks.text(delta.content)
    }
    const calls = delta.tool_calls as ChatToolCall[] | undefined
    for (const call of calls ?? []) {
      if (call.function?.name) {
        yield* blocks.toolStart(call.id ?? `call_${newId()}`, call.function.name)
      }
      if (call.function?.arguments) {
        yield* blocks.toolDelta(call.function.arguments)
      }
    }
    if (choice.finish_reason === 'tool_calls' || blocks.isToolOpen) {
      stop = 'tool_use'
    } else if (choice.finish_reason === 'length') {
      stop = 'max_tokens'
    }
  }
  yield* finish(usage, stop, blocks)
}

// ---------- OpenAI Responses ----------

const toResponsesInput = (body: CreateMessageRequest): unknown[] => {
  const input: unknown[] = []
  for (const param of body.messages) {
    if (param.role === 'latest_reminder') {
      continue
    }
    if (param.role === 'user') {
      const { text, toolResults } = flattenContent(param)
      for (const result of toolResults) {
        input.push({ type: 'function_call_output', call_id: result.id, output: result.text })
      }
      if (text) {
        input.push({ role: 'user', content: [{ type: 'input_text', text }] })
      }
      continue
    }
    const { text, calls } = assistantParts(param)
    if (text) {
      input.push({ role: 'assistant', content: [{ type: 'output_text', text }] })
    }
    for (const call of calls) {
      input.push({
        type: 'function_call',
        call_id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.input ?? {}),
      })
    }
  }
  return input
}

async function* streamResponses(target: Target, body: CreateMessageRequest, signal: AbortSignal) {
  const blocks = writer()
  const url = `${target.provider.baseUrl.replace(/\/+$/, '')}/responses`
  const tools = (body.tools ?? []).flatMap((tool) =>
    'input_schema' in tool
      ? [
          {
            type: 'function',
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
          },
        ]
      : []
  )
  const payload = {
    model: target.modelId,
    input: toResponsesInput(body),
    stream: true,
    ...(body.system ? { instructions: body.system } : {}),
    ...(body.max_tokens === undefined ? {} : { max_output_tokens: body.max_tokens }),
    ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
    ...(body.top_p === undefined ? {} : { top_p: body.top_p }),
    // Responses 接口的推理强度走 reasoning.effort
    ...(body.reasoning_effort ? { reasoning: { effort: body.reasoning_effort } } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...protocolParams('openai-responses', target.params ?? {}),
  }
  const response = await request(url, {
    method: 'POST',
    headers: {
      ...bearerHeader(target.apiKey),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  })
  let usage: MessageUsage | null = null
  let stop: StopReason = 'end_turn'
  for await (const { event, data } of readServerSentEvents(
    response.body as ReadableStream,
    signal
  )) {
    if (data === '[DONE]') {
      break
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(data)
    } catch {
      continue
    }
    const type = event || (chunk as { type?: string }).type || ''
    const item = chunk as {
      delta?: string
      item?: { type?: string; id?: string; name?: string; call_id?: string }
      response?: {
        usage?: { input_tokens?: number; output_tokens?: number }
        output?: { type?: string }[]
      }
    }
    if (type === 'response.output_text.delta' && typeof item.delta === 'string') {
      yield* blocks.text(item.delta)
      continue
    }
    if (
      (type === 'response.reasoning_summary_text.delta' ||
        type === 'response.reasoning_text.delta') &&
      typeof item.delta === 'string'
    ) {
      yield* blocks.thinking(item.delta)
      continue
    }
    if (type === 'response.output_item.added' && item.item?.type === 'function_call') {
      yield* blocks.toolStart(
        item.item.call_id ?? item.item.id ?? `call_${newId()}`,
        item.item.name ?? ''
      )
      stop = 'tool_use'
      continue
    }
    if (type === 'response.function_call_arguments.delta' && typeof item.delta === 'string') {
      yield* blocks.toolDelta(item.delta)
      continue
    }
    if (type === 'response.completed' && item.response) {
      const raw = item.response.usage
      if (raw) {
        usage = {
          input_tokens: raw.input_tokens ?? 0,
          output_tokens: raw.output_tokens ?? 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        }
      }
      if (item.response.output?.some((entry) => entry.type === 'function_call')) {
        stop = 'tool_use'
      }
    }
  }
  yield* finish(usage, stop, blocks)
}

// ---------- Gemini ----------

const toGeminiContents = (body: CreateMessageRequest): unknown[] => {
  const contents: unknown[] = []
  for (const param of body.messages) {
    if (param.role === 'latest_reminder') {
      continue
    }
    if (param.role === 'user') {
      const { text, toolResults } = flattenContent(param)
      const parts: unknown[] = []
      for (const result of toolResults) {
        parts.push({
          functionResponse: { name: 'tool', response: { content: result.text } },
        })
      }
      if (text) {
        parts.push({ text })
      }
      if (parts.length > 0) {
        contents.push({ role: 'user', parts })
      }
      continue
    }
    const { text, calls } = assistantParts(param)
    const parts: unknown[] = []
    if (text) {
      parts.push({ text })
    }
    for (const call of calls) {
      parts.push({ functionCall: { name: call.name, args: call.input ?? {} } })
    }
    if (parts.length > 0) {
      contents.push({ role: 'model', parts })
    }
  }
  return contents
}

async function* streamGemini(target: Target, body: CreateMessageRequest, signal: AbortSignal) {
  const blocks = writer()
  const base = target.provider.baseUrl.replace(/\/+$/, '')
  const key = target.apiKey.trim()
  const url = `${base}/models/${encodeURIComponent(target.modelId)}:streamGenerateContent?alt=sse${key ? `&key=${encodeURIComponent(key)}` : ''}`
  const declarations = (body.tools ?? []).flatMap((tool) =>
    'input_schema' in tool
      ? [
          {
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
          },
        ]
      : []
  )
  const geminiExtra = protocolParams('gemini', target.params ?? {})
  const geminiConfig = (geminiExtra.generationConfig ?? {}) as Record<string, unknown>
  const geminiTop = Object.fromEntries(
    Object.entries(geminiExtra).filter(([key]) => key !== 'generationConfig')
  )
  const payload = {
    contents: toGeminiContents(body),
    ...(body.system ? { systemInstruction: { parts: [{ text: body.system }] } } : {}),
    generationConfig: {
      // 思考预算：low / high / max 对应三档 token 预算，off 不启用
      ...(body.reasoning_effort
        ? {
            thinkingConfig: {
              thinkingBudget:
                body.reasoning_effort === 'low'
                  ? 1024
                  : body.reasoning_effort === 'high'
                    ? 8192
                    : 24576,
            },
          }
        : {}),
      ...(body.max_tokens === undefined ? {} : { maxOutputTokens: body.max_tokens }),
      ...(body.temperature === undefined ? {} : { temperature: body.temperature }),
      ...(body.top_p === undefined ? {} : { topP: body.top_p }),
      ...(declarations.length > 0 ? { tools: [{ functionDeclarations: declarations }] } : {}),
      ...geminiConfig,
    },
    ...geminiTop,
  }
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(payload),
    signal,
  })
  let usage: MessageUsage | null = null
  let stop: StopReason = 'end_turn'
  let callIndex = 0
  for await (const { data } of readServerSentEvents(response.body as ReadableStream, signal)) {
    let chunk: unknown
    try {
      chunk = JSON.parse(data)
    } catch {
      continue
    }
    const candidate = chunk as {
      candidates?: {
        content?: {
          parts?: {
            text?: string
            thought?: boolean
            functionCall?: { name?: string; args?: unknown }
          }[]
        }
        finishReason?: string
      }[]
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
    }
    const meta = (
      chunk as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }
    ).usageMetadata
    if (meta) {
      usage = {
        input_tokens: meta.promptTokenCount ?? 0,
        output_tokens: meta.candidatesTokenCount ?? 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      }
    }
    for (const part of candidate.candidates?.[0]?.content?.parts ?? []) {
      if (typeof part.text === 'string' && part.text) {
        yield* part.thought ? blocks.thinking(part.text) : blocks.text(part.text)
      }
      if (part.functionCall?.name) {
        callIndex += 1
        yield* blocks.toolStart(`call_${newId()}_${callIndex}`, part.functionCall.name)
        yield* blocks.toolDelta(JSON.stringify(part.functionCall.args ?? {}))
        stop = 'tool_use'
      }
    }
    const reason = candidate.candidates?.[0]?.finishReason
    if (reason === 'MAX_TOKENS') {
      stop = 'max_tokens'
    } else if (blocks.isToolOpen) {
      stop = 'tool_use'
    }
  }
  yield* finish(usage, stop, blocks)
}

// ---------- Anthropic ----------

async function* streamAnthropic(target: Target, body: CreateMessageRequest, signal: AbortSignal) {
  const base = target.provider.baseUrl.replace(/\/+$/, '')
  // 只有 DeepSeek 认识思考、标题与安全审核这些扩展字段，其他 Anthropic 兼容服务按标准字段发
  const deepseek = target.provider.presetId === 'deepseek'
  // DeepSeek 端点要求客户端工具与 deepseek_web_search 一起声明；其它兼容服务不认识 deepseek_* 工具
  const tools = isDeepSeekAnthropic(target.provider)
    ? body.tools
    : (body.tools ?? []).filter((tool) => 'input_schema' in tool)
  const payload: Record<string, unknown> = {
    model: target.modelId,
    system: body.system,
    messages: body.messages,
    max_tokens: body.max_tokens ?? DEFAULT_MAX_TOKENS,
    stream: true,
    temperature: body.temperature,
    top_p: body.top_p,
    stop_sequences: body.stop_sequences,
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(deepseek
      ? {
          thinking: body.thinking,
          title: body.title,
          safety_check: body.safety_check,
          reasoning_effort: body.reasoning_effort,
        }
      : {}),
    ...protocolParams('anthropic', target.params ?? {}),
  }
  const response = await request(`${base}/messages`, {
    method: 'POST',
    headers: {
      ...anthropicHeader(target.apiKey),
      ...(isDeepSeekAnthropic(target.provider) && carriesFile(body.messages)
        ? { 'anthropic-beta': FILES_BETA }
        : {}),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  })
  for await (const { event, data } of readServerSentEvents(
    response.body as ReadableStream,
    signal
  )) {
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      continue
    }
    if (event === 'error' || typeof (parsed as { error?: unknown }).error === 'object') {
      const message = (parsed as { error?: { message?: string } }).error?.message ?? data
      throw new ApiError('stream', message)
    }
    const value = readMessageEvent(parsed)
    if (value) {
      yield value
    }
    if ((parsed as MessageStreamEvent).type === 'message_stop') {
      return
    }
  }
}

/** 按提供商协议发起一次流式对话，事件形状统一成 Anthropic 兼容格式 */
export async function* streamTarget(
  target: Target,
  body: CreateMessageRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  if (target.provider.protocol !== 'anthropic') {
    // 兼容协议自己不发 Anthropic 事件，这里补一条开头的消息信息
    yield {
      type: 'message_start',
      message: {
        id: newId(),
        model: target.modelId,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    }
  }
  switch (target.provider.protocol) {
    case 'openai-chat':
      yield* streamChat(target, body, signal)
      return
    case 'openai-responses':
      yield* streamResponses(target, body, signal)
      return
    case 'gemini':
      yield* streamGemini(target, body, signal)
      return
    default:
      yield* streamAnthropic(target, body, signal)
  }
}

/** 上下文窗口：未知时按 8K */
export const contextTokens = (size: number): number => (size > 0 ? size : 8192)

/** 粗略估算一段文本的 token：中文近似按字符，英文按 4 字符 */
export const estimateTokens = (text: string): number => Math.ceil(clip(text, 400_000).length / 2)
