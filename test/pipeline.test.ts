import { expect, test } from "bun:test";
import { proc, runPipeline, runPipelines, task, type Stage } from "../src/core/pipeline.ts";

const source = (text: string): Stage => ({ kind: "source", display: "src", make: () => new Response(text).body! });

test("pipes a source through processes", async () => {
  const lines: string[] = [];
  const r = await runPipeline([source("b\na\nc\n"), proc("sort")], { onLine: (l) => lines.push(l) });
  expect(r.code).toBe(0);
  expect(lines).toEqual(["a", "b", "c"]);
});

test("a failing stage fails the pipeline", async () => {
  expect((await runPipeline([proc("sh", "-c", "echo oops >&2; exit 3")])).code).toBe(3);
  expect((await runPipeline([proc("false"), proc("cat")])).code).not.toBe(0);
});

test("stderr is collected", async () => {
  const r = await runPipeline([proc("sh", "-c", "echo oops >&2")]);
  expect(r.stderr).toBe("oops\n");
});

test("a sink consumes the stream", async () => {
  let got = "";
  const sink: Stage = { kind: "sink", display: "sink", consume: async (s) => void (got = await new Response(s).text()) };
  expect((await runPipeline([proc("echo", "hi"), sink])).code).toBe(0);
  expect(got).toBe("hi\n");
});

test("a throwing task fails and stops", async () => {
  let ran = false;
  const r = await runPipeline([
    task("boom", () => {
      throw new Error("nope");
    }),
    task("after", () => void (ran = true)),
  ]);
  expect(r.code).toBe(1);
  expect(r.stderr).toContain("[gaia] nope");
  expect(ran).toBe(false);
});

test("timeout kills and reports 124", async () => {
  const r = await runPipeline([proc("sleep", "10")], { timeoutMs: 200 });
  expect(r.code).toBe(124);
  expect(r.stderr).toContain("timed out");
});

test("runPipelines stops at the first failure", async () => {
  const r = await runPipelines([[proc("echo", "one")], [proc("false")], [proc("echo", "three")]]);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("one\n");
});
