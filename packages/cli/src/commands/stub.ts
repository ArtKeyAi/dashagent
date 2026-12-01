import { CliError, EXIT } from '../output';

/** A command whose behaviour another task fills in (M8b T2 and T3). Removed once every command is built. */
export const notBuilt = (name: string) => async (): Promise<never> => {
  throw new CliError(EXIT.usage, `"dashagent ${name}" isn't built yet.`, null);
};
