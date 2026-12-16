import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestFor } from '../src/suggest.ts'

const scan = (root: string[], extra: Partial<Parameters<typeof suggestFor>[0]> = {}) => suggestFor({ root, exists: [], ...extra })

test('nothing to suggest in an empty project', () => {
  assert.deepEqual(scan(['README.md', 'src/']), [])
  assert.deepEqual(scan(['Dockerfile']), [], 'a Dockerfile alone says nothing about the cloud')
})

test('deploy configs point at the cloud skills', () => {
  const s = scan(['vercel.json', 'fly.toml', 'railway.toml', 'wrangler.toml', 'cdk.json', 'azure.yaml'], { exists: ['.do/app.yaml'] })
  assert.equal(s.length, 1)
  assert.equal(s[0].module, 'snitch.cloud')
  assert.deepEqual(s[0].skills, ['snitch-vercel', 'snitch-flyio', 'snitch-railway', 'snitch-cloudflare', 'snitch-aws', 'snitch-azure', 'snitch-digitalocean'])
  assert.deepEqual(scan(['main.tf'], { terraform: ['provider "aws" {\n region = "x"\n}'] })[0].skills, ['snitch-aws'])
  assert.deepEqual(scan(['.aws/'])[0].reasons, ['.aws/'])
})

test('a web framework suggests the audits; mobile the app store check; screenplays film', () => {
  const web = scan(['package.json'], { packageJson: JSON.stringify({ dependencies: { next: '15', react: '19' } }) })
  assert.deepEqual(web, [{ module: 'snitch.audits', skills: ['snitch-security', 'snitch-ux', 'snitch-ada'], reasons: ['Next.js'] }])
  assert.deepEqual(scan(['package.json'], { packageJson: '{"dependencies":{"lodash":"4"}}' }), [])
  assert.deepEqual(scan(['package.json'], { packageJson: 'not json' }), [])
  const mobile = scan(['app.json', 'ios/'], { appJson: '{"expo":{"name":"x"}}' })
  assert.deepEqual(mobile[0].skills, ['snitch-storeready'])
  const both = scan(['vercel.json', 'pilot.fountain', 'package.json'], { packageJson: '{"devDependencies":{"svelte":"5"}}' })
  assert.deepEqual(both.map((s) => s.module), ['snitch.audits', 'snitch.film', 'snitch.cloud'])
})
