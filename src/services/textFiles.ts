import { getFileExt } from './attachments.js'

/** 二进制或需要专门解析的格式不按文本处理 */
const BINARY_EXTS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'svg',
  'svgz',
  'bmp',
  'gif',
  'webp',
  'ico',
  'xbm',
  'dib',
  'pjp',
  'tif',
  'pjpeg',
  'avif',
  'apng',
  'tiff',
  'jfif',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
])

/** 扩展名在白名单外且不是已知二进制时按文本预览 */
export const isTextPreviewable = (name: string): boolean => {
  const ext = getFileExt(name)
  return ext !== '' && !BINARY_EXTS.has(ext)
}

const CJK_CHAR = /[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/

/** 估算文本 token：中日韩字符约 1.2 token/字，其余按 2.5 字符/token */
export const estimateTokens = (text: string): number => {
  let cjk = 0
  for (const char of text) {
    if (CJK_CHAR.test(char)) {
      cjk += 1
    }
  }
  return Math.ceil(cjk * 1.2 + (text.length - cjk) / 2.5)
}
