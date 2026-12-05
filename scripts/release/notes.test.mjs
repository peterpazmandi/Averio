import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseNotes } from './notes.mjs';

const manifest = { tag: 'release-7-1', commit: 'abc123', previous: 'release-6-1',
  components: { frontend: { version: '0.5.0' }, api: { version: '0.5.0' }, worker: { version: '0.5.0' } } };

test('includes GitHub changes for the exact release range alongside component versions', () => {
  const notes = releaseNotes(manifest, 'owner/repo', (command, args) => {
    assert.equal(command, 'gh');
    assert.deepEqual(args, ['api', '--method', 'POST', 'repos/owner/repo/releases/generate-notes',
      '-f', 'tag_name=release-7-1', '-f', 'target_commitish=abc123', '-f', 'previous_tag_name=release-6-1']);
    return JSON.stringify({ body: '## What’s Changed\n* Add notifications (#51)' });
  });
  assert.match(notes, /frontend: 0\.5\.0/);
  assert.match(notes, /Add notifications \(#51\)/);
  assert.match(notes, /Database migrations/);
});

test('first release lets GitHub select the initial range', () => {
  releaseNotes({ ...manifest, previous: null }, 'owner/repo', (_, args) => {
    assert.equal(args.some(arg => arg.startsWith('previous_tag_name=')), false);
    return JSON.stringify({ body: '## What’s Changed\n* Initial release' });
  });
});

test('fails rather than publishing a release with missing change notes', () => {
  assert.throws(() => releaseNotes(manifest, 'owner/repo', () => JSON.stringify({ body: '' })), /empty release notes/);
  assert.throws(() => releaseNotes(manifest, '', () => '{}'), /GITHUB_REPOSITORY/);
  assert.throws(() => releaseNotes(manifest, 'owner/repo', () => { throw new Error('API error'); }), /API error/);
});
