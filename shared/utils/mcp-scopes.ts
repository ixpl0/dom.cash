import { MCP_SCOPES, MCP_WRITE_SCOPES, type McpScope } from '~~/shared/schemas/mcp'

export const isMcpWriteScope = (scope: McpScope): boolean => MCP_WRITE_SCOPES[scope] !== undefined

export const expandMcpScopes = (scopes: readonly McpScope[]): McpScope[] =>
  MCP_SCOPES.filter(scope => scopes.includes(scope) || scopes.some(granted => MCP_WRITE_SCOPES[granted] === scope))

export const toggleMcpScope = (scopes: readonly McpScope[], scope: McpScope, isChecked: boolean): McpScope[] =>
  isChecked
    ? expandMcpScopes([...scopes, scope])
    : scopes.filter(granted => granted !== scope && MCP_WRITE_SCOPES[granted] !== scope)
