import { create } from 'zustand'

export type TextPreview = {
  name: string
  text: string
}

type TextPreviewState = {
  preview: TextPreview | null
  open: (preview: TextPreview) => void
  close: () => void
}

/** 文本文件预览：全局只开一个，点击文件卡片时替换内容 */
export const useTextPreview = create<TextPreviewState>((set) => ({
  preview: null,
  open: (preview) => set({ preview }),
  close: () => set({ preview: null }),
}))
