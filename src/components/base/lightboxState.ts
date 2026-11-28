import { create } from 'zustand'

export type LightboxImage = { src: string; alt: string }

type LightboxState = {
  open: boolean
  images: LightboxImage[]
  index: number
  /** 打开时临时创建的 blob 地址，关闭或替换时释放 */
  revoke: string[]
}

export const useLightbox = create<LightboxState>(() => ({
  open: false,
  images: [],
  index: 0,
  revoke: [],
}))

const release = (urls: string[]) => {
  for (const url of urls) {
    if (url.startsWith('blob:')) {
      URL.revokeObjectURL(url)
    }
  }
}

export const openLightbox = (images: LightboxImage[], index = 0, revoke: string[] = []) => {
  useLightbox.setState((state) => {
    release(state.revoke)
    return { open: images.length > 0, images, index, revoke }
  })
}

export const closeLightbox = () =>
  useLightbox.setState((state) => {
    release(state.revoke)
    return { open: false, images: [], index: 0, revoke: [] }
  })

export const stepLightbox = (delta: number) =>
  useLightbox.setState((state) =>
    state.images.length < 2
      ? state
      : { index: (state.index + delta + state.images.length) % state.images.length }
  )
