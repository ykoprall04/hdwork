const fs = require('node:fs');
const path = require('node:path');
const { closeOnline } = require('../src/courier/online-closure');

async function main(argv) {
  const options = { dryRun: true };
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--execute' && options.dryRun) {
      options.dryRun = false;
      continue;
    }
    const key = { '--session': 'session', '--plan': 'file', '--expected': 'expected' }[argv[index]];
    const value = argv[++index];
    if (!key || !value || value.startsWith('--') || options[key]) throw Error('ARGUMENT_REJECTED');
    options[key] = value;
  }
  if (!path.isAbsolute(options.session ?? '') || !path.isAbsolute(options.file ?? ''))
    throw Error('EXPLICIT_SESSION_AND_PLAN_REQUIRED');
  const plan = JSON.parse(fs.readFileSync(options.file, 'utf8').replace(/^\uFEFF/, ''));
  const session = require(options.session);
  try {
    return await closeOnline(await session.pool(), { plan, dryRun: options.dryRun, expected: options.expected });
  } finally {
    await session.close?.();
  }
}

if (require.main === module) main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error.code || error.message;
  console.log(JSON.stringify({ status: 'STOP', code: /^[A-Z0-9_]+$/.test(code) ? code : 'ONLINE_CLOSURE_REJECTED' }));
  process.exitCode = 1;
});
