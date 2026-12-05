import { execFileSync } from 'node:child_process';

export function releaseNotes(manifest, repository, run = execFileSync) {
  if (!repository) throw new Error('GITHUB_REPOSITORY is required to generate release notes');
  const args = ['api', '--method', 'POST', `repos/${repository}/releases/generate-notes`,
    '-f', `tag_name=${manifest.tag}`, '-f', `target_commitish=${manifest.commit}`];
  if (manifest.previous) args.push('-f', `previous_tag_name=${manifest.previous}`);
  const result = JSON.parse(run('gh', args, { encoding: 'utf8' }));
  if (typeof result.body !== 'string' || !result.body.trim()) {
    throw new Error('GitHub returned empty release notes');
  }
  return `Release ${manifest.tag}\n\nCommit: ${manifest.commit}\n\n` +
    Object.entries(manifest.components).map(([name, value]) => `- ${name}: ${value.version}`).join('\n') +
    '\n\nDeployment uses the attached manifest and frontend archive. Database migrations run explicitly before each backend deployment.\n\n' +
    result.body.trim() + '\n';
}
