import { hostVersion } from './version.js';
import { start } from './http/server.js';

if (process.argv.includes('--version')) {
  console.log(hostVersion());
  process.exit(0);
}

start().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
