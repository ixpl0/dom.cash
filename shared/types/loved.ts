import type { z } from 'zod'
import type { createLovedItemSchema, updateLovedItemSchema, updateLovedSharesSchema } from '~~/shared/schemas/loved'

export interface LovedParticipant {
  id: string
  username: string
}

export interface LovedItem {
  id: string
  title: string
  url: string | null
  note: string
  tags: string[]
  createdAt: string
  updatedAt: string
  isOwner: boolean
  ownerUsername: string
  sharedWith: LovedParticipant[]
}

export interface LovedSharesData {
  sharedWith: LovedParticipant[]
}

export interface LovedData extends LovedSharesData {
  items: LovedItem[]
}

export interface LovedTagCount {
  tag: string
  count: number
}

export interface LovedItemFilter {
  tag: string | null
  query: string
}

export type CreateLovedItemPayload = z.infer<typeof createLovedItemSchema>

export type UpdateLovedItemPayload = z.infer<typeof updateLovedItemSchema>

export type UpdateLovedSharesPayload = z.infer<typeof updateLovedSharesSchema>
