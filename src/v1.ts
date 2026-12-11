import type { Plugin } from "@opencode-ai/plugin"
import { createImagegenTool, imageMetadata } from "./imagegen"

export const server: Plugin = async (_input, options) => {
  const imagegen = createImagegenTool(options)
  return {
    tool: {
      gpt_imagegen: {
        description: imagegen.description,
        args: imagegen.schema.shape,
        async execute(input, context) {
          const result = await imagegen.execute(input, context.directory, context.abort)
          return {
            output: result.message,
            metadata: imageMetadata(result),
          }
        },
      },
    },
  }
}
