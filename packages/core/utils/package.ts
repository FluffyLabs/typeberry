// eslint-disable-next-line import-x/no-relative-packages
import pkg from "../../../package.json" with { type: "json" };

export const name = pkg.name;
export const version = pkg.version;
