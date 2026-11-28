const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldCheckForAppUpdate } = require('./app-updater');

test('only a packaged install checks for updates', () => {
  assert.equal(shouldCheckForAppUpdate({ isPackaged: true, devMode: false }), true);
  assert.equal(shouldCheckForAppUpdate({ isPackaged: false, devMode: false }), false);
  assert.equal(shouldCheckForAppUpdate({ isPackaged: true, devMode: true }), false);
  assert.equal(shouldCheckForAppUpdate({}), false);
});
