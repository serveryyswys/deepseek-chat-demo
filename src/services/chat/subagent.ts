import { streamMessage } from '../api/client.js'
import type { ChatModel, CreateMessageRequest, MessageParam, MessageUsage } from '../api/types.js'
import { safetyCheckParam } from '../settings.js'
import { FILE_TOOLS, runFileTool, SUBAGENT_TOOL } from './fileTools.js'
import { applyEvent, settleReply, toToolRoundMessages } from './reply.js'
import type { AssistantMessage, FileAttachment } from './types.js'

/** 子代理单次派遣最多执行多少轮工具调用 */
const MAX_SUBAGENT_ROUNDS = 12
/** 用思考内容兜底时最多回传的字符数 */
const MAX_THINKING_RESULT = 8_000
const SUBAGENT_SYSTEM = `你是主代理派遣的子代理，负责完成一项具体子任务。
可以使用提供的工具（读取文件、联网搜索）或继续派遣子代理；没有附件时也能凭已有知识完成任务。
完成后必须用正文给出结论，不要把结论只写在思考里，也不要复述工具过程。`

export type SubagentOptions = {
  apiKey: string
  model: ChatModel
  task: string
  files: FileAttachment[]
  /** 当前子代理层级，主代理派遣时为 1 */
  depth: number
  /** 允许的最大递归深度 */
  maxDepth: number
  signal: AbortSignal
  onUsage?: (usage: MessageUsage) => void
}

/** 按主代理指定的文件名筛选子代理可用的文件；未指定时使用全部 */
export const pickSubagentFiles = (files: FileAttachment[], input: unknown): FileAttachment[] => {
  const names =
    input && typeof input === 'object' && Array.isArray((input as Record<string, unknown>).files)
      ? ((input as Record<string, unknown>).files as unknown[]).map((name) => String(name))
      : []
  if (names.length === 0) {
    return files
  }
  const wanted = new Set(names.map((name) => name.toLowerCase()))
  const picked = files.filter((file) => wanted.has(file.name.toLowerCase()))
  return picked.length > 0 ? picked : files
}

/**
 * 运行一个子代理：独立上下文与工具循环，结果作为工具结果返回主代理。
 * 子代理与主代理使用同一模型；思考开启以满足客户端工具的服务端约束。
 */
export const runSubagent = async (options: SubagentOptions): Promise<string> => {
  const { apiKey, model, task, files, depth, maxDepth, signal, onUsage } = options
  const tools: NonNullable<CreateMessageRequest['tools']> = [
    { type: 'deepseek_web_search', name: 'deepseek_web_search' },
  ]
  // 没有附件时不声明文件工具，避免子代理去读不存在的文件
  if (files.length > 0) {
    tools.push(...FILE_TOOLS.map((tool) => ({ ...tool })))
  }
  if (depth < maxDepth) {
    tools.push({ ...SUBAGENT_TOOL })
  }
  const fileHint =
    files.length > 0
      ? `可读取的文件（使用 read_file / grep）：\n${files.map((file) => `- ${file.name}`).join('\n')}`
      : '没有附件；不要尝试读取文件，直接使用可用工具或已有知识完成。'
  const messages: MessageParam[] = [
    {
      role: 'user',
      content: `子任务：${task || '（主代理没有说明，请按上面的任务自行判断并给出结论）'}\n\n${fileHint}`,
    },
  ]
  // 与主请求一致地携带安全审核参数
  const safety = safetyCheckParam()

  /** 最近一次有正文的结论：末轮可能只发工具调用，或把结论写进思考块 */
  let answer = ''
  let thinking = ''
  let toolCalls = 0
  try {
    for (let round = 0; round < MAX_SUBAGENT_ROUNDS; round += 1) {
      signal.throwIfAborted()
      let reply: AssistantMessage = {
        id: `sub-${Date.now()}-${round}`,
        role: 'assistant',
        createdAt: Date.now(),
        model,
        prefix: true,
        status: 'streaming',
        blocks: [],
      }
      const indexes = new Map<number, number>()
      const events = streamMessage(
        apiKey,
        {
          model,
          system: SUBAGENT_SYSTEM,
          messages,
          thinking: { type: 'enabled' },
          tools,
          ...(safety ? { safety_check: safety } : {}),
        },
        signal
      )
      for await (const event of events) {
        if (event.type === 'message_delta' && event.usage) {
          onUsage?.(event.usage)
        }
        reply = applyEvent(reply, event, Date.now(), indexes)
      }
      reply = settleReply(reply, 'done', Date.now())
      const roundText = reply.blocks
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
        .trim()
      const roundThinking = reply.blocks
        .map((block) => (block.type === 'thinking' ? block.thinking : ''))
        .join('')
        .trim()
      if (roundText) {
        answer = roundText
        thinking = ''
      } else if (roundThinking) {
        thinking = roundThinking
      }
      const toolUses = reply.blocks.filter((block) => block.type === 'tool_use')
      if (reply.stopReason !== 'tool_use' || toolUses.length === 0) {
        break
      }
      toolCalls += toolUses.length
      // 子代理同轮的多个工具与孙代理并行执行，全部返回后再继续
      const results = await Promise.all(
        toolUses.map(async (use) => {
          if (use.name === 'dispatch_subagent') {
            const input = (use.input ?? {}) as Record<string, unknown>
            return {
              id: use.id,
              content: await runSubagent({
                ...options,
                task: String(input.task ?? ''),
                files: pickSubagentFiles(files, input),
                depth: depth + 1,
              }),
            }
          }
          return { id: use.id, content: await runFileTool(use.name, use.input, files) }
        })
      )
      messages.push(...toToolRoundMessages(reply, results))
    }
  } catch (error) {
    // 用户停止时让中止信号照常向上传播
    if (signal.aborted) {
      throw error
    }
    return `子代理执行失败：${error instanceof Error ? error.message : String(error)}`
  }
  if (answer) {
    return answer
  }
  // 正文为空时退回思考内容，避免主代理收到空结果
  if (thinking) {
    return thinking.length > MAX_THINKING_RESULT
      ? `${thinking.slice(0, MAX_THINKING_RESULT)}…`
      : thinking
  }
  return toolCalls > 0
    ? `子代理执行了 ${toolCalls} 次工具调用，但没有给出结论。`
    : '子代理没有给出结论。'
}
