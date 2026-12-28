#!/usr/bin/env -S npx tsx
import { runPlan } from './commands.js';

process.exit(runPlan(process.argv.slice(2)));
