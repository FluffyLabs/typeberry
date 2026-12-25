import fs from "node:fs";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { Reporter } from "./reporter.js";

const distDir = `${import.meta.dirname}/../../dist`;
try {
  fs.mkdirSync(distDir);
} catch {
  // ignore
}

const rawSuite = process.argv[2];
if (rawSuite === undefined) {
  throw new Error("Provide 1 argument with a suite name to run.");
}
const suiteName = rawSuite.replace(/\.ts$/, "");

const stream = run({
  files: [`${import.meta.dirname}/suite.ts`],
  argv: [suiteName, ...process.argv.slice(3)],
  timeout: 25 * 60 * 1000,
  concurrency: true,
}).on("test:fail", () => {
  process.exitCode = 1;
});

stream.compose(new spec()).pipe(process.stdout);

const reporter = Reporter.new(suiteName);
const fileStream = fs.createWriteStream(`${distDir}/${suiteName}.txt`, { flags: "a" });
stream
  .compose(reporter)
  .on("end", () => {
    reporter.finalize(fileStream);
  })
  .pipe(fileStream);
