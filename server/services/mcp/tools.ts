import { getBudgetMonthTool, getBudgetSummaryTool, searchBudgetEntriesTool } from '~~/server/services/mcp/budget-tools'
import { listDocFoldersTool, searchDocumentsTool } from '~~/server/services/mcp/docs-tools'
import {
  addLovedItemTool,
  deleteLovedItemTool,
  listLovedContactsTool,
  listLovedItemsTool,
  shareAllLovedTool,
  updateLovedItemTool,
} from '~~/server/services/mcp/loved-tools'
import {
  addTaskTool,
  completeTaskTool,
  deleteTaskTool,
  listTaskContactsTool,
  listTasksTool,
  updateTaskTool,
} from '~~/server/services/mcp/todo-tools'
import type { McpTool } from '~~/server/services/mcp/tool-definition'
import type { McpScope } from '~~/shared/schemas/mcp'

const MCP_TOOLS: readonly McpTool[] = [
  getBudgetSummaryTool,
  getBudgetMonthTool,
  searchBudgetEntriesTool,
  listTasksTool,
  listTaskContactsTool,
  addTaskTool,
  updateTaskTool,
  completeTaskTool,
  deleteTaskTool,
  listDocFoldersTool,
  searchDocumentsTool,
  listLovedItemsTool,
  listLovedContactsTool,
  addLovedItemTool,
  updateLovedItemTool,
  deleteLovedItemTool,
  shareAllLovedTool,
]

export const listMcpTools = (scopes: readonly McpScope[]): McpTool[] =>
  MCP_TOOLS.filter(tool => scopes.includes(tool.scope))

export const findMcpTool = (name: string, scopes: readonly McpScope[]): McpTool | undefined =>
  listMcpTools(scopes).find(tool => tool.name === name)
