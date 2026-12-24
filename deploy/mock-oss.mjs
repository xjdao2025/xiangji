import {writeFile} from 'node:fs/promises'
import {basename,join} from 'node:path'
import assert from 'node:assert/strict'
globalThis.fetch=async(input,opts)=>{
  const url=new URL(input)
  assert.equal(url.origin,'https://fixture.oss.invalid')
  assert.ok(url.pathname.startsWith('/xiangji/v3/merchants/'))
  assert.equal(opts.method,'PUT')
  assert.ok(opts.headers.Authorization.startsWith('OSS fixture:'))
  assert.ok(opts.body.length)
  await writeFile(join(process.env.FIXTURE_DIR,basename(url.pathname)),opts.body,{flag:'wx'})
  return new Response(null,{status:200})
}
