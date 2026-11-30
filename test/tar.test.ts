import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tarCreate, tarExtract, tarFilter, tarReadFile } from "../src/core/tar.ts";

const stream = (b: Uint8Array, chunk = 7) =>
  // Small, odd-sized chunks exercise header/data boundaries that span reads.
  new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < b.length; i += chunk) c.enqueue(b.subarray(i, i + chunk));
      c.close();
    },
  });
const bytes = async (s: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(s).arrayBuffer());
const tmp = () => mkdtempSync(join(tmpdir(), "gaia-tar-"));

const files = { "a.txt": "hello", "dir/b.json": '{"x":1}', "exact.bin": new Uint8Array(512).fill(7), empty: "" };

describe("tarCreate + readers", () => {
  test("read a file back", async () => {
    const t = tarCreate(files);
    expect(await tarReadFile(stream(t), "dir/b.json")).toBe('{"x":1}');
    expect(await tarReadFile(stream(t), "nope")).toBeUndefined();
  });

  test("filter drops entries and keeps the rest intact", async () => {
    const out = await bytes(tarFilter(stream(tarCreate(files)), new Set(["a.txt"])));
    expect(await tarReadFile(stream(out), "a.txt")).toBeUndefined();
    expect(await tarReadFile(stream(out), "dir/b.json")).toBe('{"x":1}');
    expect(out.length % 512).toBe(0);
  });

  test("extract", async () => {
    const dir = tmp();
    await tarExtract(stream(tarCreate(files)), dir);
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("hello");
    expect(readFileSync(join(dir, "dir/b.json"), "utf8")).toBe('{"x":1}');
    expect(statSync(join(dir, "exact.bin")).size).toBe(512);
    expect(statSync(join(dir, "empty")).size).toBe(0);
  });

  test("names over 100 bytes are rejected", () => {
    expect(() => tarCreate({ ["x".repeat(101)]: "" })).toThrow("tar name too long");
  });
});

test("extract refuses paths outside the target dir", async () => {
  await expect(tarExtract(stream(tarCreate({ "../escape.txt": "x" })), tmp())).rejects.toThrow("unsafe path");
});

test("reads pax long names from the system tar", async () => {
  const src = tmp();
  const long = `${"d".repeat(80)}/${"f".repeat(80)}.txt`;
  mkdirSync(join(src, "d".repeat(80)));
  writeFileSync(join(src, long), "deep");
  writeFileSync(join(src, "link-target"), "t");
  const p = Bun.spawnSync(["tar", "--format", "pax", "-cf", "-", long, "link-target"], { cwd: src });
  expect(p.exitCode).toBe(0);
  expect(await tarReadFile(stream(p.stdout), long)).toBe("deep");
  const dir = tmp();
  await tarExtract(stream(p.stdout, 1000), dir);
  expect(readFileSync(join(dir, long), "utf8")).toBe("deep");
});
