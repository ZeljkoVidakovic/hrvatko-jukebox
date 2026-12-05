import { cpSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dest = path.join(root, 'dist', 'db', 'migrations');
mkdirSync(dest, { recursive: true });
cpSync(path.join(root, 'src', 'db', 'migrations'), dest, { recursive: true });
