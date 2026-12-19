import docs from '../api/rental/documents.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync} from 'node:crypto';
import read from '../api/rental/data.js';
import write from '../api/rental/write.js';

const sid='00000000-0000-4000-8000-000000000001', user='00000000-0000-4000-8000-000000000002', orgA='00000000-0000-4000-8000-000000000003', orgB='00000000-0000-4000-8000-000000000004', property='00000000-0000-4000-8000-000000000005';
function response(){return {statusCode:200,setHeader(){},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}}}

test('Bound trial non-counted operations', async () => {
 const old={...process.env}, originalFetch=globalThis.fetch;
 const {privateKey}=generateKeyPairSync('ed25519');
 Object.assign(process.env,{VERCEL_ENV:'preview',MYOPS_API_ORIGIN:'https://southerndotcom-website-git-feat-myop-ca0019-mohd-syaiful-nizam1.vercel.app', MYOPS_RENTAL_SUPABASE_URL:'https://wengxxiqwtosirealghx.supabase.co',MYOPS_RENTAL_SERVICE_ROLE_KEY:'synthetic-key',MYOPS_RENTAL_SESSION_SECRET:'synthetic-secret-12345678901234567890',MYOPS_APP_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}).toString()});
 const body=Buffer.from(JSON.stringify({sid,org:orgA,exp:Date.now()+60000})).toString('base64url');
 const mac=createHmac('sha256',process.env.MYOPS_RENTAL_SESSION_SECRET).update(body).digest('base64url');
 const headers={cookie:`__Host-opsrental-session=${body}.${mac}`,origin:'https://rental.example',host:'rental.example'};
 Object.assign(process.env,{MYOPS_RENTAL_ORGANIZATION_BOUND:'true',MYOPS_RENTAL_TRIAL_MUTATION_UAT:'true'});
 let role='admin', calls=[];
 globalThis.fetch=async(url,opts={})=>{
  const path=new URL(url).pathname;
  calls.push(path);
  if(path.includes('/object/'))return new Response('sample');
  const data={
   entitlement:{entitled:true,session_active:true,organization_id:orgA,access_mode:'trial'},
   myops_app_sessions:[{id:sid,user_id:user,product_slug:'opsrental',organization_id:orgA,revoked_at:null}],
   myops_memberships:[{user_id:user,organization_id:orgA,status:'active',role}],
   rental_properties:[{id:property,organization_id:orgA}],
   rental_documents:[{id:property,organization_id:orgA,state:'ready',storage_path:orgA+'/'+property,filename:'a.txt'}],
   'opsrental-private':{id:'opsrental-private',public:false}
  };
  return Response.json(data[path.split('/').pop()]);
 };
 async function check(handler,method,action='',org=orgA,status=200){
  const res=response();res.send=res.json;
  await handler({method,headers,query:{id:property,resource:'properties',organization_id:org,action},body:{name:'sample'}},res);
  assert.equal(res.statusCode,status,method+action+JSON.stringify(res.body));
 }
 try {
  await check(read,'GET');
  await check(write,'PATCH');
  await check(write,'DELETE');
  await check(docs,'GET','view');
  await check(docs,'GET','download');
  await check(docs,'GET','download',orgB,403);
  role='viewer';
  await check(write,'DELETE','',orgA,403);
  assert.equal(calls.some(p=>p.includes('/rpc/')||p.includes('quota')),false);
 } finally {globalThis.fetch=originalFetch;process.env=old}
});
