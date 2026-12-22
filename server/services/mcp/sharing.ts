import type { H3Event } from 'h3'
import { z } from 'zod'
import { listConnections, type Connection } from '~~/server/services/connections'
import { toolError, type McpToolResult } from '~~/server/services/mcp/tool-definition'

const USERNAME_MAX_LENGTH = 320

export const createShareWithSchema = (maxUsers: number) =>
  z.array(z.string().trim().min(1).max(USERNAME_MAX_LENGTH)).max(maxUsers)

export const toUsernames = (people: readonly Connection[]): string[] => people.map(({ username }) => username)

export const listContactNames = async (userId: string, event: H3Event): Promise<string[]> =>
  toUsernames(await listConnections(userId, event)).sort((first, second) => first.localeCompare(second))

export const findUserIds = (usernames: readonly string[], people: readonly Connection[]) => {
  const idsByUsername = new Map(people.map(({ id, username }) => [username.toLowerCase(), id]))

  return {
    userIds: usernames.flatMap(username => idsByUsername.get(username.toLowerCase()) ?? []),
    unknownUsernames: usernames.filter(username => !idsByUsername.has(username.toLowerCase())),
  }
}

export const refuseUnknownPeople = (usernames: readonly string[], contactsToolName: string): McpToolResult =>
  toolError(`Not among the people the user can share with: ${usernames.join(', ')}. ${contactsToolName} names them.`)
