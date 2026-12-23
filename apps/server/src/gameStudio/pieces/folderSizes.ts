// oxlint-disable effecttsgo/node-builtin-import -- It reads the size of a few hundred thousand files; one effect per file costs more than the read.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { nameOf, parentOf } from "../mediaIndex.ts";
import type { DiskTurns } from "../diskTurns.ts";
import { isUnreadFolder } from "../mediaKinds.ts";

export interface FolderSize {
  readonly sizeBytes: number;
  readonly files: number;
  /** When a file in it was last written, or 0 when it has none. */
  readonly modifiedMs: number;
}

export interface MeasuredFolder {
  /** Everything below it. */
  readonly all: FolderSize;
  /** Only the files that lie in it. */
  readonly own: FolderSize;
}

type Counted = { -readonly [K in keyof FolderSize]: FolderSize[K] };

const nothing = (): Counted => ({ sizeBytes: 0, files: 0, modifiedMs: 0 });

/** How deep the sizes of single folders are kept. Deeper ones count for the folder they are in. */
const KEPT_DEPTH = 4;
/** Node reads files on four threads, and the rest of the server needs some of them. */
const AT_ONCE = 2;

/** The sizes of a project's folders by path, and of the project itself under an empty one. */
export class FolderSizes {
  readonly #folders = new Map<string, { readonly all: Counted; readonly own: Counted }>();
  readonly #root: string;
  readonly #skipped: ReadonlySet<string>;

  /** `skipped` are folders that count for nothing. */
  constructor(root: string, skipped: ReadonlyArray<string> = []) {
    this.#root = root;
    this.#skipped = new Set(skipped);
  }

  at(path: string): MeasuredFolder | undefined {
    return this.#folders.get(path);
  }

  /** The folders directly inside each one. */
  get tree(): ReadonlyMap<string, ReadonlyArray<string>> {
    const folders = [...this.#folders.keys()].filter((folder) => folder !== "");
    return Map.groupBy(folders, parentOf);
  }

  /** Reads a folder and everything below it. What it finds can be asked for while it reads. */
  async measure(start: string, signal: AbortSignal, disk?: DiskTurns) {
    const depthOf = (path: string) => (path === "" ? 0 : path.split("/").length);
    const deepest = depthOf(start) + KEPT_DEPTH;
    interface Job {
      readonly path: string;
      /** What each file found here counts for. */
      readonly counts: ReadonlyArray<Counted>;
      /** Whether the folders in it get a size of their own. */
      readonly keeps: boolean;
    }
    const jobFor = (path: string, above: ReadonlyArray<Counted>, isKept: boolean): Job => {
      if (!isKept) return { path, counts: above, keeps: false };
      const folder = { all: nothing(), own: nothing() };
      this.#folders.set(path, folder);
      const keeps = depthOf(path) < deepest && !isUnreadFolder(nameOf(path));
      return { path, counts: [...above, folder.all], keeps };
    };
    const above: Counted[] = [];
    for (let at = start; at !== "";) {
      at = parentOf(at);
      const known = this.#folders.get(at);
      if (known) above.push(known.all);
    }
    const jobs = [jobFor(start, above, true)];
    let reading = 0;
    const readNext = async ({ path, counts, keeps }: Job) => {
      await disk?.next();
      const absolute = NodePath.join(this.#root, path);
      const entries = await NodeFSP.readdir(absolute, { withFileTypes: true }).catch(() => []);
      const own = this.#folders.get(path)?.own;
      const added = own ? [...counts, own] : counts;
      for (const entry of entries) {
        const child = path ? `${path}/${entry.name}` : entry.name;
        // Links are skipped, since what they lead to is counted where it is.
        if (entry.isDirectory()) {
          if (!this.#skipped.has(child)) jobs.push(jobFor(child, counts, keeps));
        } else if (entry.isFile()) {
          if (signal.aborted) return;
          const info = await NodeFSP.stat(NodePath.join(absolute, entry.name)).catch(() => null);
          if (!info) continue;
          for (const count of added) {
            count.files++;
            count.sizeBytes += info.size;
            count.modifiedMs = Math.max(count.modifiedMs, Math.floor(info.mtimeMs));
          }
        }
      }
    };
    await new Promise<void>((resolve, reject) => {
      const next = () => {
        while (reading < AT_ONCE && jobs.length > 0 && !signal.aborted) {
          reading++;
          readNext(jobs.pop()!).then(() => {
            reading--;
            next();
          }, reject);
        }
        if (reading === 0) resolve();
      };
      next();
    });
  }

  /** Takes a folder out, or only the files that lie in it, and says how much that was. */
  remove(path: string, isLoose: boolean): FolderSize {
    const folder = this.#folders.get(path);
    if (!folder) return nothing();
    const gone = { ...(isLoose ? folder.own : folder.all) };
    this.#add(path, gone, -1, isLoose);
    if (isLoose) Object.assign(folder.own, nothing());
    else {
      for (const known of this.#folders.keys()) {
        if (known === path || known.startsWith(`${path}/`)) this.#folders.delete(known);
      }
    }
    return gone;
  }

  /** Puts back what `remove` took out. */
  restore(path: string, isLoose: boolean, size: FolderSize) {
    const folder = this.#folders.get(path) ?? { all: nothing(), own: nothing() };
    this.#folders.set(path, folder);
    if (isLoose) Object.assign(folder.own, size);
    this.#add(path, size, 1, true);
  }

  #add(path: string, size: FolderSize, sign: 1 | -1, withItself: boolean) {
    for (let at: string | null = withItself ? path : parentOf(path); at !== null;) {
      const known = this.#folders.get(at);
      if (known) {
        known.all.files += sign * size.files;
        known.all.sizeBytes += sign * size.sizeBytes;
        known.all.modifiedMs = Math.max(known.all.modifiedMs, size.modifiedMs);
      }
      at = at === "" ? null : parentOf(at);
    }
  }
}
