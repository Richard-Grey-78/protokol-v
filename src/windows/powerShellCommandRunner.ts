import { execFile, spawn, ChildProcess } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface LongRunningProcess {
  readonly pid: number | undefined;
  stop(): Promise<void>;
}

export interface CommandRunner {
  run(script: string): Promise<string>;
  spawn(command: string, args: readonly string[]): LongRunningProcess;
  spawnScript(scriptPath: string, args: readonly string[]): LongRunningProcess;
}

export class PowerShellCommandRunner implements CommandRunner {
  async run(script: string): Promise<string> {
    const { stdout } = await execFileAsync("powershell", ["-NoProfile", "-Command", script], {
      windowsHide: true,
      timeout: 15_000
    });
    return stdout.trim();
  }

  spawn(command: string, args: readonly string[]): LongRunningProcess {
    const child = spawn(command, [...args], {
      windowsHide: true,
      stdio: "ignore"
    });

    return wrapChild(child);
  }

  spawnScript(scriptPath: string, args: readonly string[]): LongRunningProcess {
    const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...args], {
      windowsHide: true,
      stdio: "ignore"
    });

    return wrapChild(child);
  }
}

function wrapChild(child: ChildProcess): LongRunningProcess {
  return {
    pid: child.pid,
    async stop(): Promise<void> {
      if (child.killed) {
        return;
      }

      child.kill();
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        setTimeout(() => resolve(), 1500);
      });
    }
  };
}
