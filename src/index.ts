#!/usr/bin/env node
import { createProgram } from './cli/commands.js';
import { logger } from './lib/logger.js';

const program = createProgram();

// Graceful shutdown
process.on('SIGINT', () => {
  logger.info('Received SIGINT, shutting down');
  process.exit(0);
});

process.on('SIGTERM', () => {
  logger.info('Received SIGTERM, shutting down');
  process.exit(0);
});

program.parse(process.argv);
