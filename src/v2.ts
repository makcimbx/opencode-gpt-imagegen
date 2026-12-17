import type { Plugin } from "@opencode/plugin/promise/plugin"
import { z } from "zod"
import { createGifgenTool, gifMetadata } from "./gifgen"
import { createImagegenTool, imageMetadata } from "./imagegen"
import { loadOmniRouteSettings, loadOpenAIAuth } from "./v2-auth"

export const setup: Plugin["setup"] = async (context) => {
  const openai = () => loadOpenAIAuth(context.integration.connection)
  const omniroute = (directory: string) => loadOmniRouteSettings(context, directory)
  const imagegen = createImagegenTool(context.options, openai, omniroute)
  const gifgen = createGifgenTool(context.options, openai, omniroute)

  // Convert with the schema's own Zod instance so descriptions survive a different host Zod registry.
  const imagegenInput = z.toJSONSchema(imagegen.schema, { io: "input" })
  const gifgenInput = z.toJSONSchema(gifgen.schema, { io: "input" })
  await context.tool.transform((editor) => {
    editor.add({
      name: "gpt_imagegen",
      description: imagegen.description,
      input: imagegenInput,
      // Keep the tool available when Code Mode's execute permission is denied.
      options: { codemode: false },
      async execute(args, execution) {
        const session = await context.session.get({ sessionID: execution.sessionID })
        // Earlier V2 hosts omit signal; image generation still works without cancellation.
        const result = await imagegen.execute(args, session.location.directory, execution.signal)
        return {
          content: result.message,
          metadata: imageMetadata(result),
        }
      },
    })
    editor.add({
      name: "gpt_gifgen",
      description: gifgen.description,
      input: gifgenInput,
      options: { codemode: false },
      async execute(args, execution) {
        const session = await context.session.get({ sessionID: execution.sessionID })
        const result = await gifgen.execute(args, session.location.directory, execution.signal)
        return {
          content: result.message,
          metadata: gifMetadata(result),
        }
      },
    })
  })
}
