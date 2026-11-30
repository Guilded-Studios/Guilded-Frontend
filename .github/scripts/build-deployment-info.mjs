import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'

const run = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const sha = process.env.GITHUB_SHA || run(['rev-parse', 'HEAD'])
const previousTag = run(['tag', '--list', 'guilded-pages-*', '--sort=-version:refname']).split('\n').find(Boolean) || ''
const range = previousTag ? `${previousTag}..${sha}` : sha
const log = execFileSync('git', ['log', range, '--pretty=format:%h%x09%s'], { encoding: 'utf8' }).trim()
const changes = log ? log.split('\n').map((line) => {
  const [commit, ...subject] = line.split('\t')
  return { commit, message: subject.join('\t') }
}) : []
const deployment = {
  version: sha,
  shortVersion: sha.slice(0, 7),
  deployedAt: new Date().toISOString(),
  previousDeployment: previousTag || null,
  changelog: changes,
}
await mkdir('public', { recursive: true })
await writeFile('public/deployment.json', JSON.stringify(deployment, null, 2) + '\n')
console.log(`Prepared deployment ${deployment.shortVersion}; changelog contains ${changes.length} commit(s).`)
