import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface TextCommandAdapter {
  runText(command: string): Promise<string>;
}

export class ShellTextAdapter implements TextCommandAdapter {
  async runText(command: string): Promise<string> {
    const { stdout } = await execFileAsync(
      "sh",
      ["-lc", command],
      { windowsHide: true }
    );

    return stdout;
  }
}
