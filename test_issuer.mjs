// Only loaded in the child process of the offline integration test.
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const issuer='https://auth.openai.com';
const encoded=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
global.fetch=async(url,{body,headers})=>{
  if(url===issuer+'/.well-known/openid-configuration')return Response.json({issuer,jwks_uri:issuer+'/keys',revocation_endpoint:issuer+'/revoke'});
  if(url===issuer+'/keys')return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'test'}]});
  if(url===issuer+'/revoke'){
    assert.equal(body.get('token'),'rotated');return new Response('');
  }
  if(url===issuer+'/api/accounts/oauth/token'){
    assert.equal(body.get('client_id'),'local-test');
    if(body.get('grant_type')==='refresh_token'){
      assert.equal(body.get('refresh_token'),'fake-secret');
      return Response.json({token_type:'Bearer',refresh_token:'rotated',access_token:'new',expires_in:3600});
    }
    const [nonce,challenge]=body.get('code').split('.');
    assert.equal(challenge,createHash('sha256').update(body.get('code_verifier')).digest('base64url'));
    const data=encoded({alg:'RS256',kid:'test'})+'.'+encoded({iss:issuer,sub:'subject',aud:'local-test',nonce,exp:Date.now()/1000+3600});
    return Response.json({token_type:'Bearer',scope:'chatgpt.tokens.use.direct',expires_in:5,access_token:'old',refresh_token:'fake-secret',
      id_token:data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')});
  }
  assert.equal(headers.Authorization,'Bearer new');
  if(url==='https://api.openai.com/v1/models')return Response.json({models:[{slug:'test',visibility:'list'}]});
  assert.equal(url,'https://api.openai.com/v1/responses');
  const p=JSON.parse(body);assert.equal(p.store,false);assert.equal(p.stream,true);assert.equal(p.model,'test');
  return new Response('data: {"type":"response.output_text.delta","delta":"DAB_OK"}\n\ndata: {"type":"response.completed"}\n\n');
};
