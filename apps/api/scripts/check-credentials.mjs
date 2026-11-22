import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { format, inspect } from 'node:util';
import { createCredentialIssuer, CredentialError } from '../dist/identity/credentials.js';

// Uses only ephemeral in-memory keys. Never prints a raw credential, hash or key.
const secret = randomBytes(32);
const config = { namespace: 'local', activeKeyId: 'probe1', keys: [{ id: 'probe1', secret }] };
const issuer = createCredentialIssuer(config);
let checks = 0;
for (const purpose of ['REFRESH', 'WEB_SESSION']) {
  const generated = issuer.issue(purpose);
  assert.equal(Buffer.from(generated.reveal().split('.')[5], 'base64url').length, 32);
  assert.equal(issuer.readHash(purpose, generated.reveal()), generated.storageHash());
  assert(issuer.matches(purpose, generated.reveal(), generated.storageHash()));
  assert.notEqual(issuer.issue(purpose).reveal(), generated.reveal());
  checks++;
}
const issued = issuer.issue('REFRESH');
assert.equal(issuer.readHash('WEB_SESSION', issued.reveal()), null);
assert.equal(createCredentialIssuer({ ...config, namespace: 'staging' }).readHash('REFRESH', issued.reveal()), null);
assert.equal(issuer.matches('REFRESH', issued.reveal(), '0'.repeat(64)), false);
checks++;

const nextKey = randomBytes(32);
const rolling = createCredentialIssuer({ ...config, activeKeyId: 'probe2', keys: [...config.keys, { id: 'probe2', secret: nextKey }] });
assert(rolling.matches('REFRESH', issued.reveal(), issued.storageHash()));
const next = rolling.issue('REFRESH');
const retired = createCredentialIssuer({ ...config, activeKeyId: 'probe2', keys: [{ id: 'probe2', secret: nextKey }] });
assert.equal(retired.readHash('REFRESH', issued.reveal()), null);
assert(retired.matches('REFRESH', next.reveal(), next.storageHash()));
secret.fill(0); nextKey.fill(0);
assert(issuer.matches('REFRESH', issued.reveal(), issued.storageHash()));
assert(retired.matches('REFRESH', next.reveal(), next.storageHash()));
checks++;

for (const output of [JSON.stringify({ issued }), String(issued), format('%s %o %j', issued, issued, issued), inspect(issued, { showHidden: true, customInspect: false })]) {
  assert(!output.includes(issued.reveal())); assert(!output.includes(issued.storageHash()));
}
assert.equal(JSON.stringify(issued), '"[REDACTED_CREDENTIAL]"');
checks++;

assert.throws(() => createCredentialIssuer({ namespace: 'local', activeKeyId: 'absent', keys: [] }), CredentialError);
assert.throws(() => issuer.issue('ACCESS'), CredentialError);
assert.equal(issuer.readHash('REFRESH', 'Bearer synthetic-invalid-value'), null);
checks++;
console.log(JSON.stringify({ result: 'passed', checks, compiled: true, nativeCrypto: true, credentialsPrinted: false, credentialsIssuedToClients: false }));
