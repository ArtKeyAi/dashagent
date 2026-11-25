/** Quoting for the scripts adapters hand to the visible terminal (PowerShell on Windows, sh elsewhere). */

/** Quotes an executable path and runs it with arguments, as a one-line script. */
export function invokeScript(file: string, args: string[], platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
    return ['&', quote(file), ...args.map(quote)].join(' ');
  }
  const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
  return [quote(file), ...args.map(quote)].join(' ');
}
