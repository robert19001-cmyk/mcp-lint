import { scoreRecovery } from '../src/recover/index.js';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpLintServer } from '../src/mcp-server.js';

const validTool = {
  name: 'search',
  description: 'Search for items matching the query',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
    },
    required: ['query'],
    additionalProperties: false,
  },
};

async function connectClient() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpLintServer();
  const client = new Client({ name: 'mcp-lint-test-client', version: '0.0.0' });

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return { client, server };
}

describe('mcp-lint MCP server', () => {
  it('lists the public mcp-lint tools', async () => {
    const { client, server } = await connectClient();

    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
        'mcp_lint_list_rules',
        'mcp_lint_check_tools',
        'mcp_lint_fix_tools',
        'mcp_lint_explain_rule',
        'mcp_lint_preflight_action',
        'mcp_lint_score_recovery',
        'mcp_lint_assess_outcome_trace',
      ]));
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('lints MCP tool schemas through a structured tool call', async () => {
    const { client, server } = await connectClient();

    try {
      const response = await client.callTool({
        name: 'mcp_lint_check_tools',
        arguments: {
          tools: [validTool],
          includeScore: true,
          clients: ['openai'],
        },
      });

      expect(response.structuredContent).toMatchObject({
        summary: {
          tools: 1,
        },
      });
      expect(response.structuredContent?.quality).toMatchObject({
        tools: [
          {
            toolName: 'search',
          },
        ],
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('preflights risky actions without executing them', async () => {
    const { client, server } = await connectClient();

    try {
      const response = await client.callTool({
        name: 'mcp_lint_preflight_action',
        arguments: {
          action: {
            tool_type: 'shell',
            tool_name: 'bash',
            action: 'rm -rf /prod/data',
            target: '/prod/data',
          },
          policyYaml: `
version: 1
rules:
  - id: block-prod-delete
    when:
      tool_type: shell
      action_matches: ["rm -rf"]
      target_matches: ["/prod"]
    effect: deny
`,
        },
      });

      expect(response.structuredContent).toMatchObject({
        decision: {
          decision: 'deny',
          matched_policies: ['block-prod-delete'],
        },
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('scores result contracts and caller context consistently with the recovery SDK', async () => {
    const { client, server } = await connectClient();
    const tools = ['reserve_shelf'];
    const success = {
      tool: 'reserve_shelf', kind: 'explicit' as const, isError: false, message: 'Done.',
      contract: { requiredPaths: ['/items/0/shelf'] },
    };
    const samples = [
      { ...success, structuredContent: { items: [{ room: 1 }] } },
      { ...success, structuredContent: { items: [{ shelf: 'F4' }] } },
      { ...success, structuredContent: 7 },
      { ...success, structuredContent: null },
      { ...success, contract: { requiresBody: true }, message: '' },
      { ...success, contract: { allowsEmpty: false }, structuredContent: [] },
      { tool: 'reserve_shelf', kind: 'explicit' as const, message: 'Repeat reserve_shelf.',
        contract: { sideEffects: 'committed' as const } },
      { tool: 'reserve_shelf', kind: 'permission' as const, caller: 'shell' as const,
        message: 'Forbidden. Open the terminal and run npm login.' },
    ];
    try {
      const catalogue = await client.listTools();
      const entry = catalogue.tools.find(item => item.name === 'mcp_lint_score_recovery');
      expect(entry?.inputSchema.properties?.samples).toMatchObject({
        items: { properties: {
          contract: expect.any(Object), structuredContent: expect.any(Object), caller: expect.any(Object),
        } },
      });
      const response = await client.callTool({ name: 'mcp_lint_score_recovery', arguments: { tools, samples } });
      expect(response.structuredContent?.report).toEqual(scoreRecovery(samples, { tools }));
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('preserves JSON observations through the read-only trace tool', async () => {
    const { client, server } = await connectClient();
    const name = 'mcp_lint_assess_outcome_trace';

    try {
      const entry = (await client.listTools()).tools.find(tool => tool.name === name);
      expect(entry?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
      expect(entry?.inputSchema.properties?.trace).toMatchObject({
        items: { required: ['actionIndex', 'observation'] },
      });

      expect(entry?.outputSchema?.properties?.assessment).toMatchObject({
        oneOf: expect.arrayContaining([
          expect.objectContaining({ required: ['status', 'possibleStates'] }),
          expect.objectContaining({ required: ['status', 'reason', 'stepIndex', 'possibleStates'] }),
        ]),
      });

      const argumentsWithOwnKeys = JSON.parse(`{
        "initial":["draft"], "goal":"saved", "available":["read"],
        "actions":[{"capability":"read","edges":[
          {"from":"draft","to":"draft","observation":{"__proto__":false}},
          {"from":"draft","to":"saved","observation":{"__proto__":true}}
        ]}],
        "trace":[{"actionIndex":0,"observation":{"__proto__":true}}]
      }`);
      const good = await client.callTool({ name, arguments: argumentsWithOwnKeys });
      expect(good.structuredContent?.assessment).toEqual({ status: 'goal-confirmed', possibleStates: ['saved'] });

      argumentsWithOwnKeys.trace[0].observation = null;
      const inconsistent = await client.callTool({ name, arguments: argumentsWithOwnKeys });
      expect(inconsistent.structuredContent?.assessment).toEqual({
        status: 'inconsistent-trace', reason: 'unexpected-observation', stepIndex: 0, possibleStates: ['draft'],
      });

      delete argumentsWithOwnKeys.trace[0].observation;
      const malformed = await client.callTool({ name, arguments: argumentsWithOwnKeys });
      expect(malformed.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('scores a tool failure without calling the failing tool', async () => {
    const { client, server } = await connectClient();

    try {
      const response = await client.callTool({
        name: 'mcp_lint_score_recovery',
        arguments: {
          tools: ['login', 'search'],
          samples: [
            {
              tool: 'search',
              kind: 'credential',
              message: 'Unauthorized. Run npm login in your terminal.',
            },
          ],
        },
      });

      expect(response.structuredContent).toMatchObject({
        report: {
          errors: 2,
          recoverable: 0,
        },
      });
    } finally {
      await client.close();
      await server.close();
    }
  });
});
