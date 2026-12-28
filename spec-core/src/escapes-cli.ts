#!/usr/bin/env -S npx tsx
import { runEscapes } from './commands.js';

process.exitCode = runEscapes(process.argv.slice(2));
