/** The service version, read once from package.json. */
import { createRequire } from 'node:module';

interface PackageJson {
  readonly version: string;
}

const require = createRequire(import.meta.url);
const pkg = require('../../package.json') as PackageJson;

export const APP_VERSION: string = pkg.version;
