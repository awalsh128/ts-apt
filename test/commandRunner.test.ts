import { afterEach, describe, expect, test, vi } from "vitest";
import winston from "winston";
import { DefaultCommandRunner } from "../src/commandRunner.js";
import { CommandRunner } from "../src/types.js";
import { createRealCommandRunner, nullLogger } from "./common.js";

async function createDefaultCommandRunner(): Promise<CommandRunner> {
  return createRealCommandRunner(nullLogger, nullLogger);
}

const INPUT_TEXT = "line one\0line two\n";
// Larger than the pipe buffer, so writing fails once the reader exits.
const LARGE_INPUT = "x".repeat(4 * 1024 * 1024);

describe("default command runner", () => {
  test("captures stdout stderr and env", async () => {
    const runner = await createDefaultCommandRunner();
    const result = await runner.run(
      "bash",
      ["-lc", "echo out:$TEST_ENV; echo errline 1>&2"],
      { env: ["TEST_ENV=ok"] },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("out:ok");
    expect(result.stderr).toContain("errline");
  });

  test("ignores malformed env entries", async () => {
    const runner = await createDefaultCommandRunner();
    const result = await runner.run(
      "bash",
      ["-lc", "echo ${GOOD_ENV:-missing}"],
      { env: ["NOT_A_PAIR", "GOOD_ENV=present"] },
    );

    expect(result.stdout.trim()).toBe("present");
  });

  test("respects explicitly provided LC_ALL", async () => {
    const runner = await createDefaultCommandRunner();
    const result = await runner.run("bash", ["-lc", 'printf %s "$LC_ALL"'], {
      env: ["LC_ALL=C.UTF-8"],
    });

    expect(result.stdout).toBe("C.UTF-8");
  });

  test.each(["false", "FALSE", "0", ""])(
    "run with DEBUG=%j in env hides DEBUG from the child",
    async (debug) => {
      const runner = await createDefaultCommandRunner();
      const result = await runner.run(
        "bash",
        ["-lc", 'echo "${DEBUG-unset}"'],
        { env: [`DEBUG=${debug}`] },
      );

      expect(result.stdout.trim()).toBe("unset");
    },
  );

  test.each(["true", "1", "apt*"])(
    "run with DEBUG=%j in env passes DEBUG to the child",
    async (debug) => {
      const runner = await createDefaultCommandRunner();
      const result = await runner.run(
        "bash",
        ["-lc", 'echo "${DEBUG-unset}"'],
        { env: [`DEBUG=${debug}`] },
      );

      expect(result.stdout.trim()).toBe(debug);
    },
  );

  test("throws CommandExecutionError on non-zero exit", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("bash", ["-lc", "echo fail 1>&2; exit 7"]),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      exitCode: 7,
      command: "bash",
    });
  });

  test("throws timeout error when command exceeds timeout", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("bash", ["-lc", "sleep 2"], { timeoutMs: 50 }),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      exitCode: 124,
    });
  });

  test("run timeout with command ignoring SIGTERM kills command", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("bash", ["-c", 'trap "" TERM; sleep 10'], { timeoutMs: 50 }),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      exitCode: 124,
    });
  }, 10_000);

  test("run command killed by signal throws 128 plus signal number", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("bash", ["-c", "kill -TERM $$"]),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      exitCode: 143,
      signal: "SIGTERM",
    });
  });

  test("run non-positive timeout lets command finish", async () => {
    const runner = await createDefaultCommandRunner();

    const result = await runner.run("bash", ["-lc", "sleep 0.2; echo done"], {
      timeoutMs: -1,
    });

    expect(result.stdout.trim()).toBe("done");
  });

  test("run with input pipes data to standard input", async () => {
    const runner = await createDefaultCommandRunner();

    const result = await runner.run("cat", [], { input: INPUT_TEXT });

    expect(result.stdout).toBe(INPUT_TEXT);
  });

  test("run with input and command exiting before reading throws exit code", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("bash", ["-c", "exit 3"], { input: LARGE_INPUT }),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      exitCode: 3,
    });
  });

  test("propagates spawn errors for missing executables", async () => {
    const runner = await createDefaultCommandRunner();

    await expect(
      runner.run("/definitely/missing-command"),
    ).rejects.toBeInstanceOf(Error);
  });

  test("run logs command and stdout and stderr lines at info", async () => {
    const infoSpy = vi.spyOn(nullLogger, "info");
    const errorSpy = vi.spyOn(nullLogger, "error");
    const runner = new DefaultCommandRunner(nullLogger, nullLogger);

    await runner.run("bash", ["-lc", "echo test_out; echo test_err 1>&2"]);

    expect(infoSpy).toHaveBeenCalledWith(
      "Executing command: bash -lc echo test_out; echo test_err 1>&2",
    );
    expect(infoSpy).toHaveBeenCalledWith("test_out");
    expect(infoSpy).toHaveBeenCalledWith("test_err");
    expect(errorSpy).not.toHaveBeenCalled();
  });

  // Regression: awalsh128/cache-apt-pkgs-action#334
  test.each([
    {
      name: "a line split across chunks",
      script: "printf 'hel'; sleep 0.2; printf 'lo\\n'",
      lines: ["hello"],
    },
    {
      name: "blank lines",
      script: "printf '\\none\\n\\n   \\ntwo\\n'",
      lines: ["one", "two"],
    },
    {
      name: "carriage return progress rewrites",
      script: "printf '\\r0%% [Working]\\r             \\rGet:1 repo\\n'",
      lines: ["Get:1 repo"],
    },
    {
      name: "CRLF endings",
      script: "printf 'one\\r\\ntwo\\r\\n'",
      lines: ["one", "two"],
    },
    {
      name: "a last line without a newline",
      script: "printf 'one\\ntwo'",
      lines: ["one", "two"],
    },
  ])("run with $name logs whole visible lines", async ({ script, lines }) => {
    const execLogger = winston.createLogger({ silent: true });
    const infoSpy = vi.spyOn(execLogger, "info");
    const runner = new DefaultCommandRunner(nullLogger, execLogger);

    await runner.run("bash", ["-c", script]);

    expect(infoSpy.mock.calls).toEqual(lines.map((line) => [line]));
  });

  test("run with progress output returns it unchanged", async () => {
    const runner = new DefaultCommandRunner(nullLogger, nullLogger);

    const result = await runner.run("bash", [
      "-c",
      "printf '0%%\\r\\n\\ndone'; printf 'warn\\r\\n\\n' 1>&2",
    ]);

    expect(result.stdout).toBe("0%\r\n\ndone");
    expect(result.stderr).toBe("warn\r\n\n");
  });

  test("run with debug log level logs command and output at debug", async () => {
    const logger = winston.createLogger({ silent: true });
    const infoSpy = vi.spyOn(logger, "info");
    const debugSpy = vi.spyOn(logger, "debug");
    const runner = new DefaultCommandRunner(logger, logger);

    await runner.run("echo", ["listed"], { logLevel: "debug" });

    expect(debugSpy.mock.calls).toEqual([
      ["Executing command: echo listed"],
      ["listed"],
    ]);
    expect(infoSpy).not.toHaveBeenCalled();
  });

  test("run failing command with debug log level logs error", async () => {
    const logger = winston.createLogger({ silent: true });
    const errorSpy = vi.spyOn(logger, "error");
    const runner = new DefaultCommandRunner(logger, logger);

    const failure = runner.run("bash", ["-c", "echo broke 1>&2; exit 2"], {
      logLevel: "debug",
    });

    await expect(failure).rejects.toThrow();
    expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("failed with exit code 2:\nbroke"),
    );
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
