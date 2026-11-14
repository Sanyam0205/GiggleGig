// Small request and path checks for the desk server, kept apart so they can be tested without starting it.
import { networkInterfaces } from 'node:os';
import { resolve, sep } from 'node:path';

/** True when `path` is `dir` itself or lies inside it. A sibling such as `output-old` never passes for `output`. */
export function insideDir(path: string, dir: string): boolean {
  const p = resolve(path), d = resolve(dir);
  return p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** This machine's own IPv4 addresses on the network (never loopback). */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
}

/**
 * The Host header must name this server. A page on another site that resolves its own name to 127.0.0.1 (DNS rebinding)
 * still sends its own name here, so it is refused. `lan` lists the extra hosts allowed when LAN access is on.
 */
export function hostAllowed(host: string | undefined, port: number, lan: string[] = []): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return [...LOOPBACK, ...lan].some((name) => h === `${name}:${port}` || (port === 80 && h === name));
}

/** Job ids are 12 lowercase hex characters, or `co` + digits for adopted reports. Anything else never reaches a path or a shell. */
export const isJobId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-z]{12}$/.test(id);
