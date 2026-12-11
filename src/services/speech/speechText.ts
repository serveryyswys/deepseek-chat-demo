/**
 * 朗读前的文本清洗：服务端只过滤标准 markdown，不认我们自造的标签，
 * 因此把 XML 工具块、服务卡片 JSON、代码块、网址与常见标记符号在本地去掉，
 * 只留下值得念出来的句子。
 */

/** 代码块整段跳过：念出来只有噪音；未闭合的按到末尾处理 */
const CODE_FENCE = /```[\s\S]*?(?:```|$)/g
/** 服务卡片：里面是 JSON，不能念 */
const CARD_BLOCK = /<card>[\s\S]*?<\/card>/gi
/** 文本协议的工具调用与工具结果 */
const CALL_BLOCK = /<calltool\b[\s\S]*?(?:<\/calltool>|$)/gi
const RESULT_BLOCK = /<tool_result\b[\s\S]*?(?:<\/tool_result>|$)/gi
/** 其余标签一律丢掉，避免把尖括号念成字符 */
const ANY_TAG = /<[^>\n]{1,200}>/g
/** 图片整条跳过 */
const IMAGE = /!\[[^\]]*\]\([^)\s]*\)/g
/** 链接只留文字 */
const LINK = /\[([^\]]+)\]\([^)\s]*\)/g
/** 光秃秃的网址不念 */
const BARE_URL = /https?:\/\/\S+/g
const INLINE_CODE = /`([^`\n]+)`/g
const STRIKE = /~~([^~]+)~~/g
const BOLD = /\*\*([^*]+)\*\*/g
const ITALIC = /\*([^*\n]+)\*/g
const HEADING = /^[ \t]*#{1,6}[ \t]*/gm
const QUOTE = /^[ \t]*>[ \t]?/gm
const BULLET = /^[ \t]*[-*+][ \t]+/gm
const ORDERED = /^[ \t]*\d+[.)][ \t]+/gm
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm
/** 表格分隔行（| --- | :---: |）只留噪音，整行去掉 */
const TABLE_RULE = /^[ \t|:-]*\|[ \t|:-]*$/gm
/** 挡板标记只去符号；图片已在前面处理，不会误伤 */
const SPOILER = /!([^!\n]+)!/g
/** 卡片占位用的私用区字符 */
const PLACEHOLDER = /[\uE000-\uF8FF]/g

export const toSpeechText = (text: string): string =>
  text
    .replace(CODE_FENCE, ' ')
    .replace(CARD_BLOCK, ' ')
    .replace(CALL_BLOCK, ' ')
    .replace(RESULT_BLOCK, ' ')
    .replace(ANY_TAG, ' ')
    .replace(PLACEHOLDER, ' ')
    .replace(IMAGE, ' ')
    .replace(LINK, '$1')
    .replace(BARE_URL, ' ')
    .replace(INLINE_CODE, '$1')
    .replace(STRIKE, '$1')
    .replace(BOLD, '$1')
    .replace(ITALIC, '$1')
    .replace(HEADING, '')
    .replace(QUOTE, '')
    .replace(BULLET, '')
    .replace(ORDERED, '')
    .replace(RULE, '')
    .replace(TABLE_RULE, '')
    .replace(SPOILER, '$1')
    // 表格竖线：首尾去掉，中间的换成停顿
    .replace(/^[ \t]*\|[ \t]*/gm, '')
    .replace(/[ \t]*\|[ \t]*$/gm, '')
    .replace(/[ \t]*\|[ \t]*/g, '，')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ?\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
