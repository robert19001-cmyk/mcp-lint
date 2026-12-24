#!/usr/bin/env node
import { Command } from 'commander';
import { registerCheckCommand } from './cli/commands/check.js';
import { registerFixCommand } from './cli/commands/fix.js';
import { registerInitCommand } from './cli/commands/init.js';
import { registerCompatCommand } from './cli/commands/compat.js';
import { registerExplainCommand } from './cli/commands/explain.js';
import { registerDiffCommand } from './cli/commands/diff.js';
import { registerPreflightCommand } from './cli/commands/preflight.js';
import { registerRecoverCommand } from './cli/commands/recover.js';
import { registerSnapshotCommand } from './cli/commands/snapshot.js';
import { registerReportCommand } from './cli/commands/report.js';
import { registerCatalogCommand } from './cli/commands/catalog.js';
import { registerResponsesCommand } from './cli/commands/responses.js';
import { registerOutcomeCommand } from './cli/commands/outcome.js';
import { registerBadgeCommand } from './cli/commands/badge.js';
import { registerRankCommand } from './cli/commands/rank.js';
import { VERSION } from './version.js';

const program = new Command();

program
  .name('mcp-lint')
  .description('Lint MCP tool schemas and score whether an agent can recover from tool failures')
  .version(VERSION);

registerCheckCommand(program);
registerFixCommand(program);
registerInitCommand(program);
registerCompatCommand(program);
registerExplainCommand(program);
registerDiffCommand(program);
registerPreflightCommand(program);
registerRecoverCommand(program);
registerSnapshotCommand(program);
registerReportCommand(program);
registerCatalogCommand(program);
registerResponsesCommand(program);
registerOutcomeCommand(program);
registerBadgeCommand(program);
registerRankCommand(program);

program.command('serve')
  .description('Start the MCP server over standard input and output')
  .action(async () => {
    const { startStdioServer } = await import('./mcp-server.js');
    await startStdioServer();
  });

await program.parseAsync();
