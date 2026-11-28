import { create } from 'zustand'

type ConversationSearchState = { open: boolean }

const useConversationSearchState = create<ConversationSearchState>(() => ({ open: false }))

export const useConversationSearch = () => useConversationSearchState((state) => state.open)

export const openConversationSearch = () => useConversationSearchState.setState({ open: true })

export const closeConversationSearch = () => useConversationSearchState.setState({ open: false })
