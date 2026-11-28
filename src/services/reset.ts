import { closeDB } from './chat/db.js'

/** 本机所有设置的键前缀；会话与附件在 IndexedDB 里 */
const PREFIX = 'chat-demo:'

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name)
    // 被阻塞时也继续：关闭页面后浏览器会接着删完
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })

/**
 * 重置所有设置与会话：清空 IndexedDB 与本地设置（含密钥、协同存储、删除记录），
 * 然后重新加载。需要从云端恢复时，重新填连接信息同步一次即可。
 */
export const resetAll = async (): Promise<void> => {
  await closeDB()
  await deleteDatabase('chat-demo')
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PREFIX)) {
      localStorage.removeItem(key)
    }
  }
  location.reload()
}
