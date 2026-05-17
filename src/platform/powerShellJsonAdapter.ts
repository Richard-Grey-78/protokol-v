import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function normalizeArray<T>(value: T | readonly T[] | null | undefined): readonly T[] {
  if (value === undefined || value === null) {
    return [];
  }

  if (Array.isArray(value)) {
    return value;
  }

  return [value as T];
}

export interface JsonCommandAdapter {
  runJson<T>(command: string): Promise<readonly T[]>;
}

export class PowerShellJsonAdapter implements JsonCommandAdapter {
  async runJson<T>(command: string): Promise<readonly T[]> {
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-Command", command],
      {
        windowsHide: true,
        timeout: 10_000
      }
    );

    const text = stdout.trim();
    if (!text) {
      return [];
    }

    const parsed = JSON.parse(text) as T | readonly T[] | null;
    return normalizeArray(parsed);
  }
}
