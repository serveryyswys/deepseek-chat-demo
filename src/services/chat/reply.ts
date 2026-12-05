import type {
  AssistantBlockParam,
  FileBlockParam,
  MessageParam,
  MessageStreamEvent,
  OutputBlockStart,
  TextBlockParam,
} from '../api/types.js'
import type {
  AssistantMessage,
  FileAttachment,
  Message,
  ReplyBlock,
  ReplyStatus,
  UserMessage,
} from './types.js'

/**
 * 文件按 Files API 的 file_id（附件的 serverId）引用：图片用 image 块，其余用 document 块。
 * 发送前 streamReply 会先补齐 serverId；仍为 null 的是本地没有原件的附件，不进入请求。
 * 精细阅读模式下列出文件名而不发送正文，由 read_file / grep 按需读取。
 */
const toFileBlocks = (
  files: FileAttachment[],
  excerpts?: Map<string, string>,
  listOnly = false
): (FileBlockParam | TextBlockParam)[] =>
  files.flatMap(({ serverId, isImage }): (FileBlockParam | TextBlockParam)[] => {
    if (!serverId) {
      return []
    }
    if (listOnly && !isImage) {
      return []
    }
    // 文本附件过长时改发截取后的正文，避免服务端按全文计算 token 后整条拒绝
    const excerpt = excerpts?.get(serverId)
    if (excerpt) {
      return [{ type: 'text' as const, text: excerpt }]
    }
    return [
      {
        type: isImage ? 'image' : 'document',
        source: { type: 'file', file_id: serverId },
      },
    ]
  })

/** 精细阅读：只给文件名与体积，模型用工具读取正文 */
const fileListText = (files: FileAttachment[]): string => {
  const items = files.filter((file) => !file.isImage).map((file) => `- ${file.name}`)
  if (items.length === 0) {
    return ''
  }
  return `【用户上传了以下文件，正文未放入上下文。你可以用 read_file 按行读取、grep 按正则检索（格式见系统说明），不要说读不了文件】\n${items.join('\n')}`
}

const parseToolInput = (json: string | undefined): unknown => {
  if (!json) {
    return {}
  }
  try {
    return JSON.parse(json)
  } catch {
    return {}
  }
}

const toReplyBlock = (block: OutputBlockStart, now: number): ReplyBlock | null => {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text, citations: block.citations ?? [] }
    case 'thinking':
      return {
        type: 'thinking',
        thinking: block.thinking,
        signature: block.signature,
        startedAt: now,
      }
    case 'server_tool_use':
    case 'web_search_tool_result':
    case 'web_fetch_tool_result':
      return block
    case 'tool_use':
      // 部分服务端在 start 块里就给完整参数，其余走 input_json_delta
      return {
        type: 'tool_use',
        id: block.id,
        name: block.name,
        input: block.input ?? {},
        inputJson: '',
      }
    default:
      return null
  }
}

const updateBlock = (
  reply: AssistantMessage,
  index: number,
  update: (block: ReplyBlock) => ReplyBlock
): AssistantMessage => {
  const block = reply.blocks[index]
  if (!block) {
    return reply
  }
  const blocks = [...reply.blocks]
  blocks[index] = update(block)
  return { ...reply, blocks }
}

/**
 * 把一个流式事件合并进回复：只追加可识别的内容块，用本次请求的临时索引映射处理增量。
 * 跳过的块不占位；续写直接追加到已有内容之后，message_delta 更新结束原因与累计用量。
 */
export const applyEvent = (
  reply: AssistantMessage,
  event: MessageStreamEvent,
  now: number,
  blockIndexes: Map<number, number>
): AssistantMessage => {
  const next: AssistantMessage =
    reply.status === 'streaming' ? reply : { ...reply, status: 'streaming' }
  switch (event.type) {
    case 'message_start':
      return { ...next, usage: event.message.usage ?? next.usage }
    case 'content_block_start': {
      blockIndexes.delete(event.index)
      const block = toReplyBlock(event.content_block, now)
      if (!block) {
        // 客户端工具内容不保存；未完成的工具往返也不能作为续写前缀。
        return event.content_block.type === 'tool_use' ? { ...next, prefix: false } : next
      }
      blockIndexes.set(event.index, next.blocks.length)
      return { ...next, blocks: [...next.blocks, block] }
    }
    case 'content_block_delta': {
      const index = blockIndexes.get(event.index)
      if (index === undefined) {
        return next
      }
      const { delta } = event
      return updateBlock(next, index, (block) => {
        if (block.type === 'text' && delta.type === 'text_delta') {
          return { ...block, text: block.text + delta.text }
        }
        if (block.type === 'thinking' && delta.type === 'thinking_delta') {
          return { ...block, thinking: block.thinking + delta.thinking }
        }
        if (block.type === 'thinking' && delta.type === 'signature_delta') {
          return { ...block, signature: (block.signature ?? '') + delta.signature }
        }
        if (block.type === 'text' && delta.type === 'citations_delta') {
          return { ...block, citations: [...(block.citations ?? []), delta.citation] }
        }
        if (block.type === 'tool_use' && delta.type === 'input_json_delta') {
          return { ...block, inputJson: (block.inputJson ?? '') + delta.partial_json }
        }
        return block
      })
    }
    case 'content_block_stop': {
      const index = blockIndexes.get(event.index)
      if (index === undefined) {
        return next
      }
      blockIndexes.delete(event.index)
      return updateBlock(next, index, (block) => {
        if (block.type === 'tool_use') {
          // start 块已带完整参数时以它为准；否则用累积的 input_json_delta
          const input = block.inputJson ? parseToolInput(block.inputJson) : block.input
          return { ...block, input: input ?? {}, status: 'running' }
        }
        return block.type === 'thinking' &&
          block.startedAt !== undefined &&
          block.endedAt === undefined
          ? { ...block, endedAt: now }
          : block
      })
    }
    case 'message_delta':
      return {
        ...next,
        stopReason: event.delta.stop_reason,
        stopDetails: event.delta.stop_details,
        usage: event.usage ?? next.usage,
      }
    default:
      return next
  }
}

/**
 * 回复结束：未结束的思考块以当前时间收尾。
 * 安全拒绝（stop_reason: refusal）时已下发的思考与正文不能撤回，按协议要求由客户端丢弃，只保留工具块。
 */
export const settleReply = (
  reply: AssistantMessage,
  status: Extract<ReplyStatus, 'done' | 'stopped' | 'error'>,
  now: number,
  error?: AssistantMessage['error']
): AssistantMessage => ({
  ...reply,
  status,
  error,
  blocks: reply.blocks.flatMap((block): ReplyBlock[] => {
    if (reply.stopReason === 'refusal' && (block.type === 'thinking' || block.type === 'text')) {
      return []
    }
    return block.type === 'thinking' && block.startedAt !== undefined && block.endedAt === undefined
      ? [{ ...block, endedAt: now }]
      : [block]
  }),
})

/** 回复里所有文本块拼起来，用于复制与判断是否有回答 */
export const getReplyText = (reply: AssistantMessage) =>
  reply.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')

/**
 * 只有正常达到输出上限或被停止的回复可续写，报错回复不能续写。
 * 末条限制由调用方判断，拒绝和客户端工具调用不能续写。
 * 本轮含服务端工具调用或结果（含 READ_LINK 和孤立结果块）的回复不能续写。
 * 服务端模板提示不能作为续写前缀。
 */
export const canContinueReply = (reply: AssistantMessage): boolean => {
  if (
    !reply.prefix ||
    reply.stopReason === 'refusal' ||
    reply.stopReason === 'tool_use' ||
    reply.blocks.some(
      (block) =>
        block.type === 'server_tool_use' ||
        block.type === 'web_search_tool_result' ||
        block.type === 'web_fetch_tool_result' ||
        (block.type === 'text' && block.isTemplate)
    )
  ) {
    return false
  }
  return (
    reply.status === 'stopped' || (reply.status === 'done' && reply.stopReason === 'max_tokens')
  )
}

/**
 * 已结束或停止且有回答文本的回复才放进上下文；被安全拒绝的轮次不回传。
 * 服务端模板提示不进入上下文。
 */
const isUsableReply = (message: Message): message is AssistantMessage =>
  message.role === 'assistant' &&
  (message.status === 'done' || message.status === 'stopped') &&
  message.stopReason !== 'refusal' &&
  !message.blocks.some((block) => block.type === 'text' && block.isTemplate) &&
  getReplyText(message) !== ''

/** 有文件时用内容块数组：先文件后文本，文件按 Files API 的 file_id 引用 */
const toUserParam = (
  { content, files }: UserMessage,
  excerpts?: Map<string, string>,
  listOnly = false
): MessageParam => {
  const blocks = toFileBlocks(files, excerpts, listOnly)
  const list = listOnly ? fileListText(files) : ''
  const text = [list, content].filter(Boolean).join('\n\n')
  return blocks.length === 0
    ? { role: 'user', content: text }
    : {
        role: 'user',
        content: [...blocks, ...(text ? [{ type: 'text' as const, text }] : [])],
      }
}

/**
 * assistant 的内容块按历史与续写场景转换：
 * - 历史思考及其签名不回传；开启思考时续写只保留本轮非空白思考及其签名；
 * - 文本块去掉 citations（服务端忽略）。相邻文本直接拼接，被思考或工具隔开的文本用空行连接；
 *   省略历史思考后仍保留其前后正文的空行；
 * - 工具调用和结果只保留 kind 为 read_link 的块，其他历史工具块不回传；
 * - 阅读链接结果原样回传，保留 signature：服务端解密后将页面拼回该轮提问末尾；
 */
const toAssistantParam = (
  { blocks }: AssistantMessage,
  prefix = false,
  thinking = false
): Extract<MessageParam, { role: 'assistant' }> => {
  const content: AssistantBlockParam[] = []
  // 成功阅读的网页靠签名恢复正文；缺少有效签名时，调用与结果都不回传。
  const unsignedReadLinks = new Set(
    blocks.flatMap((block) =>
      block.type === 'web_fetch_tool_result' &&
      block.kind === 'read_link' &&
      block.content.type === 'web_fetch_result' &&
      !block.signature?.trim()
        ? [block.tool_use_id]
        : []
    )
  )
  /** 正在拼接的文本块；遇到任何非文本块（含不回传的思考块）就结束 */
  let text: TextBlockParam | null = null
  for (const block of blocks) {
    // 空思考不改变续写位置，也不应把两段正文隔开，导致后端额外插入空行。
    if (prefix && block.type === 'thinking' && !block.thinking.trim()) {
      continue
    }
    if (block.type === 'text') {
      const clean = block.text
      if (!clean.trim()) {
        continue
      }
      if (text) {
        text.text += clean
      } else {
        const previous = content.at(-1)
        text = {
          type: 'text',
          text: `${previous?.type === 'text' ? '\n\n' : ''}${clean}`,
        }
        content.push(text)
      }
      continue
    }
    text = null
    if (prefix && thinking && block.type === 'thinking') {
      // 续写保留本轮思考，历史轮次的思考省略。
      const { type, thinking, signature } = block
      content.push({ type, thinking, signature: signature ?? '' })
    } else if (
      block.type === 'server_tool_use' &&
      block.kind === 'read_link' &&
      !unsignedReadLinks.has(block.id)
    ) {
      const { type, id, name, input, kind } = block
      content.push({ type, id, name, input, kind })
    } else if (
      block.type === 'web_fetch_tool_result' &&
      block.kind === 'read_link' &&
      !unsignedReadLinks.has(block.tool_use_id)
    ) {
      content.push(block)
    }
  }
  return {
    role: 'assistant',
    content: content.filter((block) => block.type !== 'text' || block.text !== ''),
  }
}

/** 历史中会进入请求上下文的轮次：提问后紧跟可用回答的才保留 */
export const getContextRounds = (history: Message[]): [UserMessage, AssistantMessage][] => {
  const rounds: [UserMessage, AssistantMessage][] = []
  for (let i = 0; i + 1 < history.length; i++) {
    const [user, reply] = [history[i], history[i + 1]]
    if (user.role === 'user' && isUsableReply(reply)) {
      rounds.push([user, reply])
      i++
    }
  }
  return rounds
}

/** 工具结果正文与要一起放进上下文的图片 */
const toResultContent = (
  result: { content: string; images?: string[] },
  carried: string[] = []
): string | (TextBlockParam | FileBlockParam)[] => {
  const images = result.images?.length ? result.images : carried
  if (images.length === 0) {
    return result.content
  }
  return [
    { type: 'text', text: result.content },
    ...images.map((file_id) => ({
      type: 'image' as const,
      source: { type: 'file' as const, file_id },
    })),
  ]
}

/** 工具往返：assistant 的思考、正文与 tool_use 后接 user 的 tool_result */
export const toToolRoundMessages = (
  reply: AssistantMessage,
  results: { id: string; content: string; images?: string[]; isError?: boolean }[],
  fromIndex = 0,
  carried: string[] = []
): MessageParam[] => {
  const content: AssistantBlockParam[] = []
  for (const block of reply.blocks.slice(fromIndex)) {
    if (block.type === 'text' && block.text) {
      content.push({ type: 'text', text: block.text })
    } else if (block.type === 'thinking' && block.thinking.trim()) {
      content.push({ type: 'thinking', thinking: block.thinking, signature: block.signature ?? '' })
    } else if (block.type === 'tool_use') {
      content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input ?? {} })
    }
  }
  // 本轮没有新图时，把之前读过的图并进第一条工具结果：后续轮次（例如又去联网检索）仍能看到图片
  const none = !results.some((result) => result.images?.length)
  return [
    { role: 'assistant', content },
    {
      role: 'user',
      content: results.map((result, index) => ({
        type: 'tool_result' as const,
        tool_use_id: result.id,
        content: toResultContent(result, index === 0 && none ? carried : []),
        ...(result.isError ? { is_error: true } : {}),
      })),
    },
  ]
}

/** 非思考模式的文本工具往返：清理后的助手正文 + 工具结果 */
export const toTextRoundMessages = (
  reply: AssistantMessage,
  toolResult: string,
  images: string[] = [],
  carried: string[] = []
): MessageParam[] => {
  const assistant = toAssistantParam(reply)
  // 只有工具指令、没有正文时补一句占位，避免发出空 assistant
  return [
    assistant.content.length > 0
      ? assistant
      : { role: 'assistant', content: [{ type: 'text', text: '（正在读取文件）' }] },
    {
      role: 'user',
      content: toResultContent({ content: toolResult, images }, carried),
    },
  ]
}

/**
 * 把会话转成请求的 messages：只保留「提问 + 有回答的回复」成对的轮次，最后接上本轮提问。
 * 失败或没有回答的轮次不进上下文。续写时末尾再带上本轮 assistant。
 */
export const toRequestMessages = (
  history: Message[],
  question: UserMessage,
  prefix?: AssistantMessage,
  thinking = prefix?.thinking ?? false,
  latestReminder?: string,
  supportsReminder = true,
  excerpts?: Map<string, string>,
  listOnly = false
): MessageParam[] => {
  const messages: MessageParam[] = []
  let previousReminder: string | undefined
  const appendReminder = (reminder: string | undefined) => {
    // deepseek-v4-pro 不支持 latest_reminder 角色，跳过以免整条请求被拒
    if (!supportsReminder) {
      return
    }
    // 仅在当前分支首次出现或内容变化时插入快照；缺少快照的消息保持原有内容。
    if (reminder && reminder !== previousReminder) {
      messages.push({ role: 'latest_reminder', content: reminder })
      previousReminder = reminder
    }
  }
  for (const [user, reply] of getContextRounds(history)) {
    // 历史提问没有文字、附件也都没有 serverId 时，提问为空，连同回答一起省略。
    if (
      !user.content &&
      toFileBlocks(user.files, excerpts, listOnly).length === 0 &&
      !(listOnly && fileListText(user.files))
    ) {
      continue
    }
    appendReminder(reply.latestReminder)
    messages.push(toUserParam(user, excerpts, listOnly), toAssistantParam(reply))
  }
  appendReminder(latestReminder)
  messages.push(toUserParam(question, excerpts, listOnly))
  if (prefix?.prefix) {
    const assistant = toAssistantParam(prefix, true, thinking)
    // 没有非空白正文或有效思考时直接重发原问题，避免服务端拒绝空 Prefill。
    if (
      assistant.content.some(
        (block) =>
          (block.type === 'text' && block.text.trim()) ||
          (block.type === 'thinking' && block.thinking.trim())
      )
    ) {
      messages.push(assistant)
    }
  }
  return messages
}

/** 思考用时（秒），至少 1 秒 */
export const getThinkingSeconds = (startedAt: number, endedAt: number) =>
  Math.max(1, Math.round((endedAt - startedAt) / 1000))
