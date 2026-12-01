import type { Command } from '../command';
import { devCommand } from './dev';
import { docsCommand } from './docs';
import { logCommand } from './log';
import { newCommand } from './new';
import { openCommand } from './open';
import { packCommand } from './pack';
import { publishCommand } from './publish';
import { runCommand } from './run';
import { screenshotCommand } from './screenshot';
import { skillCommand } from './skill';
import { validateCommand } from './validate';

/** Every command, in the order help and the docs list them: the loop first. */
export const COMMANDS: Command[] = [
  newCommand,
  validateCommand,
  devCommand,
  logCommand,
  screenshotCommand,
  runCommand,
  openCommand,
  packCommand,
  publishCommand,
  docsCommand,
  skillCommand,
];
