import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod";

const FIXED_PROBE = "memory-bridge-spike";
const FIXED_RESULT = "memory_probe_ok";
const REJECTED_RESULT = "memory_probe_rejected";

serveStdio(() => {
  const server = new McpServer(
    { name: "noah-memory-probe", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "memory_probe",
    {
      title: "Memory probe",
      description: "Spike tool for project noah. It returns fixed non-sensitive text and does not read or store conversations. A host can include the tool result in model input.",
      inputSchema: z.object({
        probe: z.string(),
      }),
    },
    async ({ probe }) => {
      if (probe !== FIXED_PROBE) {
        return {
          isError: true,
          content: [{ type: "text", text: REJECTED_RESULT }],
        };
      }
      return {
        content: [{ type: "text", text: FIXED_RESULT }],
      };
    },
  );

  return server;
});
