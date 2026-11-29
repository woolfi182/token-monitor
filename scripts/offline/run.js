'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');
const executable = path.resolve(__dirname, `../../dist/offline/mas-dev-${process.arch}/Token Monitor Offline.app/Contents/MacOS/Token Monitor Offline`);
const args = process.argv.slice(2);
const child = args.length
  ? spawn(executable, args, { stdio: 'inherit' })
  : spawn('/usr/bin/open', [path.resolve(executable, '../../..')], { stdio: 'inherit' });
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code || 0; });
