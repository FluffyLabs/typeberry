import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Compatibility, CURRENT_VERSION, DEFAULT_VERSION, GpVersion } from "./compatibility.js";

describe("GrayPaper compatibility", { concurrency: false }, () => {
  let savedVersion = CURRENT_VERSION;

  beforeEach(() => {
    savedVersion = CURRENT_VERSION;
  });

  afterEach(() => {
    Compatibility.override(savedVersion);
  });

  it("Should check with default value if env is not set", () => {
    Compatibility.override(undefined);
    assert.equal(Compatibility.is(DEFAULT_VERSION), true);
  });

  it("Should check with env variable if env variable was set", () => {
    Compatibility.override(GpVersion.V0_8_0);
    assert.equal(Compatibility.is(GpVersion.V0_8_0), true);
    assert.equal(Compatibility.is(GpVersion.V0_7_2), false);
  });

  it("Should check version ordering (isGreaterOrEqual)", () => {
    Compatibility.override(GpVersion.V0_7_2);
    assert.equal(Compatibility.isGreaterOrEqual(GpVersion.V0_7_2), true);
    assert.equal(Compatibility.isGreaterOrEqual(GpVersion.V0_8_0), false);

    Compatibility.override(GpVersion.V0_8_0);
    assert.equal(Compatibility.isGreaterOrEqual(GpVersion.V0_7_2), true);
    assert.equal(Compatibility.isGreaterOrEqual(GpVersion.V0_8_0), true);
  });
});
