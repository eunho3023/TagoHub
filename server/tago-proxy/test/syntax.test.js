// 웹 화면 코드가 문법에 맞는지: bus.js 처럼 시험이 직접 부르지 않는 파일은 이름이 겹치기만 해도 화면이 통째로 안 열리는데 시험은 통과했음 (2026-12-24)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const dir = new URL("../site/js/", import.meta.url);
const check = (name) => new Promise((done) => {
  const p = spawn(process.execPath, ["--input-type=module", "--check"], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => { err += d; });
  p.on("close", (code) => done(code ? name + "\n" + err : null));
  p.stdin.on("error", () => {});
  p.stdin.end(readFileSync(new URL(name, dir)));
});

test("웹 화면 코드 문법", async () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".js")), bad = [];
  for (let i = 0; i < files.length; i += 6) bad.push(...(await Promise.all(files.slice(i, i + 6).map(check))).filter(Boolean));
  assert.ok(files.length > 10);
  assert.deepEqual(bad, []);
});
