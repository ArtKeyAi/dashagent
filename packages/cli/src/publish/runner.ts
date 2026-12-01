import { runProcess, type Ran } from '../spawn';

/**
 * How publish runs git and the GitHub CLI: one function, so the tests give a fake one and never touch the network or a
 * real account. Arguments go to the program as a list, never through a shell.
 */
export type Runner = (program: 'git' | 'gh', args: string[], options: { cwd: string }) => Promise<Ran>;

export const realRunner: Runner = (program, args, { cwd }) => runProcess(program, args, { cwd });

/** The runner `dashagent publish` uses; tests replace it. */
export const publishDeps: { runner: Runner } = { runner: realRunner };
