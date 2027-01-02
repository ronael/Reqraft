import {
  access,
  chmod,
  chown,
  link,
  mkdir,
  readlink,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { constants, type Stats } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

export interface WriteAtomicFileOptions {
  mode?: number;
  dirMode?: number;
  encoding?: BufferEncoding;
  overwrite?: boolean;
  /**
   * Publishes the file only once its content is on the disk. Without it, a
   * power cut right after a write can leave an empty file under the new name.
   */
  flush?: boolean;
  /**
   * For a file that belongs to the person rather than to Requigami: the new one
   * takes the permissions and the owner of the one it replaces, `mode` being
   * for a file that does not exist yet, and one they made read-only is refused.
   */
  keepPermissions?: boolean;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/**
 * The file to write: the one a symbolic link leads to, or the path itself.
 *
 * Renaming over a link puts a file in its place, and the one it led to, often
 * kept in a synced or versioned folder, silently stops following.
 */
async function followLink(targetPath: string): Promise<string> {
  const destination = await readlink(targetPath).catch(() => undefined);
  if (destination === undefined) return targetPath;
  try {
    return await realpath(targetPath);
  } catch (error) {
    if (!isMissing(error)) throw error;
    // Nothing there yet: the link says where the file has to be created.
    return path.resolve(await realpath(path.dirname(targetPath)), destination);
  }
}

/**
 * The permissions and owner a new file must take over, if it replaces one.
 *
 * A rename asks for no right on the file it replaces. Checked here, or a file
 * made read-only to keep programs out of it would be changed all the same.
 */
async function findReplacedFile(filePath: string): Promise<Stats | undefined> {
  try {
    await access(filePath, constants.W_OK);
    return await stat(filePath);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Writes a file atomically by creating a uniquely named temporary file in the
 * destination directory, writing the content with specified permissions (default 0600),
 * and atomically publishing it at the target path, or where that path leads
 * when it is a symbolic link.
 */
export async function writeAtomicFile(
  targetPath: string,
  content: string | Uint8Array,
  options: WriteAtomicFileOptions = {},
): Promise<void> {
  const {
    mode = 0o600,
    dirMode = 0o700,
    encoding = "utf8",
    overwrite = true,
    flush = false,
    keepPermissions = false,
  } = options;
  // Without overwrite, a link is a name already taken, like any other file.
  const filePath = overwrite ? await followLink(targetPath) : targetPath;
  const replaced = keepPermissions ? await findReplacedFile(filePath) : undefined;
  const targetDir = path.dirname(filePath);
  await mkdir(targetDir, { recursive: true, mode: dirMode });

  const tempPath = path.join(
    targetDir,
    // Unpredictable suffix: the temp file already holds the final content before
    // publication, so its name must not be guessable by another process.
    `.tmp.${String(process.pid)}.${String(Date.now())}.${randomUUID()}`,
  );

  // Never wider than the final permissions, even for an instant: the temporary
  // file already holds the content.
  const createMode = replaced?.mode ?? mode;

  try {
    if (typeof content === "string") {
      await writeFile(tempPath, content, { encoding, mode: createMode, flush });
    } else {
      await writeFile(tempPath, content, { mode: createMode, flush });
    }
    if (replaced !== undefined) {
      // Under `sudo`, the file would otherwise end up belonging to root. Anyone
      // else may not give a file away, and has no need to.
      await chown(tempPath, replaced.uid, replaced.gid).catch(() => undefined);
      // The umask may have removed rights that the replaced file had.
      await chmod(tempPath, replaced.mode & 0o7777);
    }

    if (overwrite) {
      await rename(tempPath, filePath);
      return;
    }

    // `link` fails with EEXIST instead of replacing an existing target. This
    // closes the race between a preliminary existence check and publication.
    await link(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }

  // The target now exists and is complete: a failure to remove the extra link
  // must not be reported as a write failure.
  await unlink(tempPath).catch(() => undefined);
}
