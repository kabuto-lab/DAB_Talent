import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtempSync,rmSync,statSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {streamText,identity} from './chatgpt.mjs';

test('SSE completion required, UTF-8, no partial report',async()=>{
  const evt=t=>'data: '+JSON.stringify(t)+'\r\n\r\n';
  const partial=evt({type:'response.output_text.delta',delta:'Анкета'});
  await assert.rejects(streamText(new Response(partial)));
  assert.equal(await streamText(new Response(partial+evt({type:'response.completed'}))),'Анкета');
  await assert.rejects(streamText(new Response(partial+evt({type:'response.failed'}))));
});

test('local setup, OAuth and inference with a stub issuer',async t=>{
  const home=mkdtempSync(join(tmpdir(),'dab-ai-'));
  const child=spawn(process.execPath,['--import','./test_issuer.mjs','./chatgpt.mjs','setup'],
    {env:{HOME:home,PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','inherit']});
  t.after(()=>{child.kill();rmSync(home,{recursive:true,force:true})});
  const [line]=await once(child.stdout,'data');
  const url=line.toString().trim(),origin=new URL(url).origin;
  assert.ok(origin.startsWith('http://127.0.0.1:'));
  const post=(action,from=origin)=>fetch(url+'/'+action,{method:'POST',headers:{origin:from},redirect:'manual'});
  const dir=join(home,'Library/Application Support/DAB Talent/ChatGPT');
  const saved=()=>JSON.parse(readFileSync(join(dir,'session.json')));
  assert.match(await (await fetch(url)).text(),/Continue with ChatGPT/);
  assert.equal((await post('login','https://bad.example')).status,403);
  const location=new URL((await post('login')).headers.get('location'));
  const params=location.searchParams;
  assert.equal(location.origin,'https://auth.openai.com');
  assert.equal(params.get('client_id'),'dynamic_agent_client');
  assert.equal(params.get('code_challenge_method'),'S256');
  assert.equal(params.get('agent_name_hint'),'DAB Talent');
  const cb=params.get('redirect_uri');
  assert.equal((await fetch(cb+'?state=x')).status,403);
  const callback=cb+'?client_id=local-test&state='+params.get('state')+'&code='+params.get('nonce')+'.'+params.get('code_challenge');
  const html=await (await fetch(callback)).text();
  assert.match(html,/ChatGPT подключён/);
  assert.ok(!html.includes('fake-secret'));
  assert.equal((await fetch(callback)).status,403);
  assert.equal(statSync(join(dir,'session.json')).mode&0o777,0o600);
  assert.equal(saved().sub,'subject');
  assert.equal(existsSync(join(dir,'enabled')),false);
  assert.match(await (await post('enable')).text(),/Проверка прошла/);
  assert.equal(existsSync(join(dir,'enabled')),true);
  assert.equal(saved().refresh_token,'rotated');
  assert.match(await (await post('logout')).text(),/Аккаунт отключён/);
  assert.equal(existsSync(join(dir,'enabled')),false);
  assert.equal(saved().access_token,undefined);
  const again=new URL((await post('login')).headers.get('location')).searchParams;
  assert.equal(again.get('client_id'),'local-test');
  assert.equal(again.get('ext_agent_host_id'),params.get('ext_agent_host_id'));
});
test('identity rejects wrong subject binding, nonce, expiry or signature',async t=>{
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const original=global.fetch;t.after(()=>global.fetch=original);
  const iss='https://auth.openai.com';
  global.fetch=async url=>Response.json(url.endsWith('/keys')?
    {keys:[{...publicKey.export({format:'jwk'}),kid:'test'}]}:{issuer:iss,jwks_uri:iss+'/keys'});
  const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  function token(p){
    const msg=enc({alg:'RS256',kid:'test'})+'.'+enc({iss,sub:'demo',exp:Date.now()/1000+100,nonce:'abc',aud:'id',...p});
    return msg+'.'+sign('RSA-SHA256',Buffer.from(msg),privateKey).toString('base64url');
  }
  assert.equal((await identity(token({}),'id','abc')).sub,'demo');
  for(const p of [{sub:''},{exp:3},{nonce:'other'},{iss:'bad'},{aud:'bad'}])
    await assert.rejects(identity(token(p),'id','abc'));
  await assert.rejects(identity(token({})+'ab','id','abc'));
});
