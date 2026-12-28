#!/usr/bin/env -S npx tsx
import { runCheck } from './commands.js';

process.exit(runCheck(process.argv.slice(2)));
