// One shared, test-only exact-source gate. Accept accidental outer ASCII
// whitespace in the owner-protected nonsecret value, never GitHub's own SHA.
// Length + lowercase hex are checked before exact equality.
import {pathToFileURL} from 'node:url';
export function approvedShaMatches(value, actual) {
  if (typeof value !== 'string' || typeof actual !== 'string') return false;
  const normalized=value.replace(/^[\x09-\x0d\x20]+|[\x09-\x0d\x20]+$/g,'');
  return normalized.length===40 && /^[a-f0-9]{40}$/.test(normalized) &&
    actual.length===40 && /^[a-f0-9]{40}$/.test(actual) && normalized===actual;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(!approvedShaMatches(process.env.BM_APPROVED_TEST_SHA,process.env.GITHUB_SHA)){
    console.error('FAIL exact approved source identity');
    process.exitCode=1;
  } else console.log('PASS exact approved source identity');
}
