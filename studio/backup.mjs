const bytes=new TextEncoder();
const encode=data=>btoa(String.fromCharCode(...new Uint8Array(data)));
const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
async function derive(password,salt){
  if(password.length<16)throw Error('Use a backup passphrase of at least 16 characters.');
  const material=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
    material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(token,password){
  if(!/^[a-f0-9]{64}$/.test(token))throw Error('Enter a valid workspace key first.');
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(password,salt),bytes.encode(token));
  return JSON.stringify({version:1,salt:encode(salt),iv:encode(iv),data:encode(data)});
}
export async function unseal(text,password){
  if(text.length>1024)throw Error('Invalid backup');
  const obj=JSON.parse(text);
  const salt=decode(obj.salt),iv=decode(obj.iv),data=decode(obj.data);
  if(obj.version!==1||salt.length!==16||iv.length!==12||data.length!==80)throw Error('Invalid backup');
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv},await derive(password,salt),data);
  const token=new TextDecoder().decode(raw);
  if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid key');
  return token;
}
