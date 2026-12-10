import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** Real path when it exists, else the real parent plus the name, else the absolute spelling. */
function realOrResolved(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    try {
      return join(realpathSync.native(dirname(path)), basename(path));
    } catch {
      return resolve(path);
    }
  }
}

/**
 * Whether `candidate` is `root` or below it, after resolving links and `..`. Windows compares
 * case-insensitively, as its filesystem does. A sibling such as `root-other` is outside.
 */
export function isWithin(root: string, candidate: string): boolean {
  const fold = process.platform === 'win32' ? (value: string) => value.toLowerCase() : (value: string) => value;
  const from = fold(realOrResolved(root));
  const to = fold(realOrResolved(candidate));
  const part = relative(from, to);
  return part === '' || (!part.startsWith('..') && !isAbsolute(part));
}
