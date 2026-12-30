// Local DAB Talent client. No bot keys, browser cookies or Codex credentials.
import * as fs from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {randomBytes, randomUUID, createHash, createPublicKey, verify} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const issuer='https://auth.openai.com', api='https://api.openai.com/v1';
const perm='chatgpt.tokens.use.direct', dynamic='dynamic_agent_client';
const dir=join(homedir(),'Library/Application Support/DAB Talent/ChatGPT');
const path=join(dir,'session.json'), flag=join(dir,'enabled'), lock=join(dir,'lock');
const random=()=>randomBytes(32).toString('base64url');
function check(ok){if(!ok)throw Error('invalid')}
function write(file,data){
  const temp=file+'.'+random();
  fs.writeFileSync(temp,data,{flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
}
function read(){return JSON.parse(fs.readFileSync(path,'utf8'))}
function save(data){write(path,JSON.stringify(data))}
function disable(){fs.rmSync(flag,{force:true})}
async function serial(fn){
  for(let i=0;;i++){
    try{fs.mkdirSync(lock,{mode:0o700});break}
    catch(e){
      if(e.code!=='EEXIST'||i>120)throw e;
      try{if(Date.now()-fs.statSync(lock).mtimeMs>90000)fs.rmdirSync(lock)}catch{}
      await delay(100);
    }
  }
  try{return await fn()}finally{fs.rmdirSync(lock)}
}
async function request(url,opts={},ms=10000){
  const res=await fetch(url,{...opts,signal:AbortSignal.timeout(ms),redirect:'error'});
  if(!res.ok){
    const err=Error('http');err.status=res.status;
    if(res.status===400)try{err.expired=(await res.json()).error==='invalid_grant'}catch{}
    throw err;
  }
  return res;
}
async function discovery(key){
  const config=await (await request(issuer+'/.well-known/openid-configuration')).json();
  check(config.issuer===issuer && new URL(config[key]).origin===issuer);
  return config[key];
}
export async function identity(jwt,id,nonce){
  const parts=jwt.split('.');
  check(parts.length===3);
  const parse=i=>JSON.parse(Buffer.from(parts[i],'base64url').toString());
  const header=parse(0);
  check(header.alg==='RS256' && !!header.kid);
  const jwks=await (await request(await discovery('jwks_uri'))).json();
  const key=jwks.keys.find(k=>k.kid===header.kid && k.kty==='RSA' && (!k.use||k.use==='sig'));
  check(key && verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),
      createPublicKey({key,format:'jwk'}),Buffer.from(parts[2],'base64url')));
  const p=parse(1),aud=[].concat(p.aud),now=Date.now()/1000;
  check(p.iss===issuer && aud.includes(id) && (aud.length===1||p.azp===id)
    && (!p.azp||p.azp===id) && Number.isFinite(p.exp) && p.exp>now && (!p.nbf||p.nbf<=now)
    && p.nonce===nonce && typeof p.sub==='string' && p.sub);
  return p;
}
async function grant(id,params){
  return (await request(issuer+'/api/accounts/oauth/token',{method:'POST',
    body:new URLSearchParams({...params,client_id:id,resource:api})})).json()
}
function credentials(old,t){
  const scopes=t.scope===undefined?old.scopes:t.scope.split(/\s+/);
  check(t.access_token && t.expires_in>0 && t.token_type?.toLowerCase()==='bearer');
  return {...old,access_token:t.access_token,refresh_token:t.refresh_token||old.refresh_token,
    id_token:t.id_token||old.id_token,expires:Date.now()+t.expires_in*1000,scopes};
}
async function access(active){
  return serial(async()=>{
    const s=read();
    check(!active||fs.existsSync(flag));
    check(s.scopes?.includes(perm));
    if(s.expires>Date.now()+60000)return s.access_token;
    try{
      check(s.refresh_token);
      const t=await grant(s.client_id,{grant_type:'refresh_token',refresh_token:s.refresh_token});
      const next=credentials(s,t);
      save(next);
      if(!next.scopes?.includes(perm)){disable();throw Error('scope')}
      return next.access_token;
    }catch(e){if(e.expired||e.status===401||!s.refresh_token)disable();throw e}
  });
}
async function logout(){
  disable();
  return serial(async()=>{
    const s=read();
    let confirmed=false;
    if(s.refresh_token)for(let i=0;i<2;i++){
      try{
        const endpoint=await discovery('revocation_endpoint');
        const res=await request(endpoint,{method:'POST',body:new URLSearchParams({
          token:s.refresh_token,token_type_hint:'refresh_token',client_id:s.client_id})});
        confirmed=res.status===200;break;
      }catch(e){if(e.status<500)break;await delay(600)}
    }
    save({host:s.host,client_id:s.client_id,sub:s.sub,welcome:s.welcome});
    return confirmed;
  })
}
export async function streamText(res){
  let pending='',answer='',done=false;
  for await(const chunk of res.body.pipeThrough(new TextDecoderStream())){
    const lines=(pending+chunk).split('\n');pending=lines.pop();
    check(pending.length<2000000);
    for(const line of lines){
      if(!line.startsWith('data:'))continue;
      const data=line.slice(5).trim();
      if(!data||data==='[DONE]')continue;
      const e=JSON.parse(data);
      if(e.type==='response.output_text.delta')answer+=e.delta;
      check(answer.length<16000 && !['response.failed','response.incomplete','error','response.refusal.delta'].includes(e.type));
      if(e.type==='response.completed'){
        check(!e.response?.status||e.response.status==='completed');
        done=true;
        if(!answer)answer=(e.response?.output||[]).flatMap(o=>o.content||[]).map(c=>c.text||'').join('');
      }
    }
  }
  check(done&&answer.trim());return answer.trim();
}
export async function infer({instructions,data,files=[]},active=true){
  const headers={Authorization:'Bearer '+await access(active)};
  const {models}=await (await request(api+'/models',{headers})).json();
  const available=models.filter(m=>m.visibility==='list'&&m.slug);
  const model=(available.find(m=>m.slug.includes('mini'))||available[0])?.slug;
  check(model && (!active || fs.existsSync(flag)));
  const content=[{type:'input_text',text:JSON.stringify(data)},...files];
  const res=await request(api+'/responses',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({model,store:false,stream:true,instructions,input:[{role:'user',content}]})},35000);
  return streamText(res);
}

function describe(e){
  if(e.status===429)return 'Лимит запросов. Проверь использование подписки или повтори позже.';
  if(e.status===401||e.expired)return 'Сеанс истёк. Войди снова.';
  if(e.status===403)return 'Доступ по подписке не разрешён. Проверь настройки ChatGPT.';
  return 'Не удалось завершить проверку. Проверь подключение и повтори вход.';
}
export function setup(){
  const secret='/setup/'+random();
  let origin,attempt,working=false;
  const server=createServer(async(req,res)=>{
    res.setTimeout(65000);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    const redirect=to=>{res.writeHead(303,{Location:to});res.end()};
    const reject=()=>{res.writeHead(403);res.end('Ссылка недействительна. Открой настройки через DAB Talent.')};
    if(!origin||'http://'+req.headers.host!==origin||!req.url.startsWith('/'))return reject();
    const url=new URL(origin+req.url),route=url.pathname,cb=origin+'/auth/callback';
    const button=(act,label,cls='')=>'<form method="post" action="'+secret+'/'+act+'"><button class="'+cls+'">'+label+'</button></form>';
    function page(msg='',welcome=false){
      const s=read(),allowed=s.scopes?.includes(perm),enabled=fs.existsSync(flag)&&allowed;
      res.end('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DAB Talent · ChatGPT</title>'+
        '<style>body{font:16px/1.5 -apple-system,system-ui;margin:0;background:#f3f5fa;color:#192238}main{max-width:460px;margin:8vh auto;padding:32px;background:white;border-radius:24px;box-shadow:0 12px 40px #1622490b}b,a{color:#2658ae}h1{font-size:26px;line-height:1.2}button{width:100%;font:600 16px system-ui;padding:14px;border:0;border-radius:14px;background:#12151b;color:white;margin:6px 0;cursor:pointer}.secondary{background:#eef3fa;color:#253449}aside{background:#ecf7f4;border-radius:12px;padding:14px}small{display:block;margin:14px 0;color:#596579}dialog{border:0;border-radius:18px;max-width:340px;padding:24px;box-shadow:0 0 0 100vmax #16224988}</style><main><b>DAB Talent</b><h1>'+
        (enabled?'Разбор в боте включён':allowed?'Подписка подключена':'Подключить ChatGPT')+'</h1>'+
        (msg?'<aside>'+msg+'</aside>':'')+
        '<p>ChatGPT поможет уточнить ответы и подготовит разбор для руководителя. Решение о найме остаётся за человеком.</p>'+
        '<p>После включения новые анкеты и задания автоматически разбираются с помощью OpenAI. Старые заявки останутся без изменений.</p>'+
        '<p>Запросы используют лимиты подписки и доступные по настройкам кредиты. <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener">Проверить лимиты</a></p>'+
        (enabled?button('off','Приостановить разбор'):allowed?button('enable','Проверить и включить'):'')+
        (!enabled?button('login','Continue with ChatGPT',allowed?'secondary':''):'')+
        (s.access_token?button('logout','Отключить аккаунт','secondary'):'')+
        '<small>Проверка использует один запрос с вымышленными данными. Настройки открыты на этом Mac на 15 минут.</small>'+
        (welcome?'<dialog open style="top:20vh"><b>ChatGPT подключён</b><p>Запросы будут расходовать лимиты твоего плана. Их можно менять в настройках ChatGPT. Разбор пока выключен.</p>'+button('continue','Понятно')+'</dialog>':'')+'</main></html>');
    }
    if(route===secret&&req.method==='GET')return page();
    const callback=route==='/auth/callback'&&req.method==='GET';
    if(!callback && (req.method!=='POST'||req.headers.origin!==origin||!route.startsWith(secret+'/')))return reject();
    if(callback&&(!attempt||url.searchParams.get('state')!==attempt.state))return reject();
    if(working){res.writeHead(409);res.end('Проверка уже идёт');return}
    working=true;
    try{
      const s=read();
      if(callback){
        const a=attempt;attempt=null;
        const q=url.searchParams;
        if(q.has('error'))return page('Вход отменён.');
        const id=q.get('client_id')||a.id,code=q.get('code');
        check(code&&id&&id!==dynamic&&(!a.id||a.id===id)&&s.client_id===a.id);
        const welcome=await serial(async()=>{
          const old=read();check(old.client_id===a.id);
          if(!a.id)save({...old,client_id:id});
          const t=await grant(id,{grant_type:'authorization_code',code,code_verifier:a.verifier,redirect_uri:cb});
          const who=await identity(t.id_token,id,a.nonce);
          check(!old.sub||old.sub===who.sub);
          const next=credentials({host:s.host,client_id:id,sub:who.sub,welcome:old.welcome},t);
          const show=next.scopes?.includes(perm)&&!old.welcome;
          disable();save({...next,welcome:old.welcome||show});
          return show;
        });
        if(!read().scopes?.includes(perm))return page('Вход выполнен. Для разбора разреши использование плана ChatGPT при повторном входе.');
        return page('',welcome);
      }
      if(route===secret+'/login'){
        const a=attempt={id:s.client_id,verifier:random(),state:random(),nonce:random()};
        const params=new URLSearchParams({client_id:a.id||dynamic,...(!a.id?{agent_name_hint:'DAB Talent'}:{}),
          ext_agent_host_id:s.host,response_type:'code',redirect_uri:cb,scope:'openid profile email offline_access resource.invoke '+perm,
          resource:api,state:a.state,nonce:a.nonce,code_challenge_method:'S256',
          code_challenge:createHash('sha256').update(a.verifier).digest('base64url')});
        return redirect(issuer+'/api/accounts/authorize?'+params);
      }
      if(route===secret+'/logout'){attempt=null;return page(await logout()?'Аккаунт отключён.':'На Mac выполнен выход. Отзыв доступа не подтверждён. Отключи приложение в ChatGPT.')}
      if(route===secret+'/off'){attempt=null;disable();return redirect(secret)}
      if(route===secret+'/continue')return redirect(secret);
      if(route===secret+'/enable'){
        check(!fs.existsSync(flag)&&s.scopes?.includes(perm));
        const answer=await infer({instructions:'Ответь ровно DAB_OK',data:{example:'Учебный пример без персональных данных'}},false);
        check(answer==='DAB_OK'&&s.sub&&read().sub===s.sub&&read().access_token);
        write(flag,'1');return page('Проверка прошла. Можно закрыть вкладку.');
      }
      reject();
    }catch(e){page(describe(e))}finally{working=false}
  });
  server.listen(0,'127.0.0.1',()=>{
    origin='http://127.0.0.1:'+server.address().port;
    process.stdout.write(origin+secret+'\n');
  });
  setTimeout(()=>server.close(),900000).unref();
  return server;
}

async function main(){
  process.umask(0o077);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(process.argv[2]==='setup'){
    await serial(async()=>{if(!fs.existsSync(path))save({host:'urn:uuid:'+randomUUID()})});
    setup();return;
  }
  check(process.argv[2]==='review'&&fs.existsSync(flag));
  const chunks=[];for await(const c of process.stdin)chunks.push(c);
  try{
    const text=await infer(JSON.parse(Buffer.concat(chunks).toString()));
    process.stdout.write(JSON.stringify({text}));
  }catch(e){
    if([401,403].includes(e.status))disable();
    process.stdout.write(JSON.stringify({error:describe(e)}));
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
  if(process.argv[2]==='setup')process.stderr.write(['EPERM','EACCES','ENOENT','EADDRINUSE'].includes(e.code)?e.code+'\n':'Setup unavailable\n');
  process.exitCode=1;
});
