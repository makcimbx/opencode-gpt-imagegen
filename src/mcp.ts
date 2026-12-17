#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/server"
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { version } from "../package.json"
import { createGifgenTool } from "./gifgen"
import { createImagegenTool } from "./imagegen"

// Claude Code passes the project root as CLAUDE_PROJECT_DIR; other MCP clients start the server inside it.
const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd()

serveStdio(() => {
  const server = new McpServer({ name: "gpt-imagegen", version }, { capabilities: { tools: {} } })
  const imagegen = createImagegenTool(undefined)
  server.registerTool(
    "gpt_imagegen",
    {
      description: imagegen.description,
      inputSchema: imagegen.schema,
    },
    async (args) => {
      const { message } = await imagegen.execute(args, projectDir)
      return { content: [{ type: "text", text: message }] }
    },
  )
  const gifgen = createGifgenTool(undefined)
  server.registerTool(
    "gpt_gifgen",
    {
      description: gifgen.description,
      inputSchema: gifgen.schema,
    },
    async (args) => {
      const { message } = await gifgen.execute(args, projectDir)
      return { content: [{ type: "text", text: message }] }
    },
  )
  return server
})
