const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const uid = () => crypto.randomUUID();
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function sha(s){return hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));}
async function passwordHash(password,salt){const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:180000,hash:'SHA-256'},key,256));}
function cookie(name,value,opts=''){return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; ${opts}`;}
async function rateLimited(req,env,scope,limit=10){const ip=req.headers.get('CF-Connecting-IP')||'unknown';const key=await sha(scope+':'+ip),now=Date.now(),windowMs=15*60*1000;await env.DB.prepare('INSERT INTO auth_attempts(attempt_key,hits,window_start) VALUES(?,1,?) ON CONFLICT(attempt_key) DO UPDATE SET hits=CASE WHEN window_start<? THEN 1 ELSE hits+1 END,window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END').bind(key,now,now-windowMs,now-windowMs).run();const r=await env.DB.prepare('SELECT hits,window_start FROM auth_attempts WHERE attempt_key=?').bind(key).first();return !!r&&r.hits>limit&&r.window_start>now-windowMs;}
async function sendMail(env,to,subject,html){
 if(!env.RESEND_API_KEY||!env.MAIL_FROM||!env.APP_URL)throw new Error('Invio email non configurato: servono RESEND_API_KEY, MAIL_FROM e APP_URL');
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.MAIL_FROM,to:[to],subject,html})});
 if(!r.ok)throw new Error('Servizio email non disponibile');return await r.json();
}
async function issueAuthToken(env,user,purpose){
 await env.DB.prepare('DELETE FROM auth_tokens WHERE user_id=? AND purpose=?').bind(user.id,purpose).run();
 const token=uid()+uid(),expires=Date.now()+(purpose==='password_reset'?30:1440)*60*1000;
 await env.DB.prepare('INSERT INTO auth_tokens(id,user_id,token_hash,purpose,expires_at) VALUES(?,?,?,?,?)').bind(uid(),user.id,await sha(token),purpose,expires).run();
 const path=purpose==='password_reset'?'reset-password':'verify-email';
 const link=`${env.APP_URL.replace(/\/$/,'')}/?${path}=${encodeURIComponent(token)}`;
 const subject=purpose==='password_reset'?'Reimposta la password MAKER PRINT LAB':'Verifica la tua email MAKER PRINT LAB';
 const action=purpose==='password_reset'?'Reimposta password':'Verifica email';
 await sendMail(env,user.email,subject,`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>MAKER PRINT LAB</h2><p>Hai richiesto questa operazione per il tuo account.</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#a6e22e;color:#111;text-decoration:none;border-radius:8px;font-weight:bold">${action}</a></p><p>Il link scade ${purpose==='password_reset'?'tra 30 minuti':'tra 24 ore'}. Se non sei stato tu, ignora questa email.</p></div>`);
}
async function currentUser(req,env){const token=(req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('mpl_session='))?.slice(12);if(!token)return null;const h=await sha(token);return await env.DB.prepare('SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(h,Date.now()).first();}
const admin = u => u?.role==='admin';
async function notify(env,userId,type,title,message,quoteId=null){if(!userId)return;await env.DB.prepare('INSERT INTO notifications(id,user_id,type,title,message,quote_id) VALUES(?,?,?,?,?,?)').bind(uid(),userId,type,title,message,quoteId).run();}
async function body(req,maxBytes=1024*1024){const declared=Number(req.headers.get('content-length')||0);if(declared>maxBytes)throw new Error('Richiesta troppo grande');const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>maxBytes)throw new Error('Richiesta troppo grande');try{return raw?JSON.parse(raw):{}}catch{throw new Error('Formato richiesta non valido')}}
async function filePut(env,file,folder){
 if(!file||typeof file!=='string'||!file.startsWith('data:'))return null;
 const m=file.match(/^data:([^;,]+);base64,([\s\S]+)$/);if(!m)throw Error('File non valido');
 const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'})[m[1]];if(!ext)throw Error('Formato non supportato');
 if(folder==='products'&&ext==='pdf')throw Error('Per le foto prodotto sono ammessi solo PNG, JPG e WebP');
 const encoded=m[2];if(encoded.length>Math.ceil(1*1024*1024*4/3)+8)throw Error('File massimo 1 MB');
 let bytes;try{bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));}catch{throw Error('File codificato non valido');}
 if(!bytes.length||bytes.length>1*1024*1024)throw Error('File massimo 1 MB');
 const starts=(sig,offset=0)=>sig.every((v,i)=>bytes[offset+i]===v);
 let valid=false;
 if(ext==='png')valid=starts([137,80,78,71,13,10,26,10]);
 if(ext==='jpg')valid=starts([255,216,255]);
 if(ext==='webp')valid=starts([82,73,70,70])&&starts([87,69,66,80],8);
 if(ext==='pdf')valid=starts([37,80,68,70,45]);
 if(!valid)throw Error('Il contenuto del file non corrisponde al formato dichiarato');
 const key=`${folder}/${uid()}.${ext}`;await env.DB.prepare('INSERT INTO stored_files(file_key,content_type,data,size_bytes) VALUES(?,?,?,?)').bind(key,m[1],bytes,bytes.byteLength).run();return key;
}
async function route(req,env){const url=new URL(req.url),p=url.pathname,m=req.method; if(p==='/api/health')return json({ok:true,app:'MAKER PRINT LAB'});
 if(p==='/api/status') {const a=await env.DB.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").first();return json({adminConfigured:!!a});}
 if(p==='/api/setup'&&m==='POST'){if(await rateLimited(req,env,'setup',5))return json({error:'Troppi tentativi di configurazione. Riprova tra 15 minuti.'},429);const b=await body(req);if(!env.ADMIN_SETUP_KEY||b.setupKey!==env.ADMIN_SETUP_KEY)return json({error:'Chiave di configurazione non valida'},403);const exists=await env.DB.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").first();if(exists)return json({error:'Amministratore già configurato'},409);if(!b.name||!b.email||!b.password||b.password.length<10)return json({error:'Inserisci nome, email e password di almeno 10 caratteri'},400);const salt=uid(),hash=await passwordHash(b.password,salt);await env.DB.prepare('INSERT INTO users(id,name,email,password_hash,password_salt,role) VALUES(?,?,?,?,?,?)').bind(uid(),b.name.trim(),b.email.trim().toLowerCase(),hash,salt,'admin').run();return json({ok:true,message:'Amministratore creato. Ora puoi accedere.'});}
 if(p==='/api/register'&&m==='POST'){if(await rateLimited(req,env,'register',5))return json({error:'Troppi tentativi. Riprova tra 15 minuti.'},429);const b=await body(req);if(!b.name||!b.email||!b.password||b.password.length<10)return json({error:'Compila i campi. Password minima 10 caratteri.'},400);const salt=uid(),hash=await passwordHash(b.password,salt);try{await env.DB.prepare('INSERT INTO users(id,name,email,password_hash,password_salt) VALUES(?,?,?,?,?)').bind(uid(),b.name.trim(),b.email.trim().toLowerCase(),hash,salt).run();}catch{return json({error:'Email già registrata'},409)}const created=await env.DB.prepare('SELECT id,email FROM users WHERE email=?').bind(b.email.trim().toLowerCase()).first();let verificationEmailSent=false;try{await issueAuthToken(env,created,'email_verify');verificationEmailSent=true}catch{}return json({ok:true,verificationEmailSent,message:verificationEmailSent?'Account creato. Controlla la tua email per verificare l’indirizzo.':'Account creato. La verifica email sarà disponibile dopo la configurazione del servizio email.'});}
 if(p==='/api/forgot-password'&&m==='POST'){
  if(await rateLimited(req,env,'forgot-password',5))return json({error:'Troppi tentativi. Riprova tra 15 minuti.'},429);
  const b=await body(req),email=String(b.email||'').trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email))return json({error:'Inserisci un indirizzo email valido'},400);
  const u=await env.DB.prepare('SELECT id,email FROM users WHERE email=?').bind(email).first();
  if(u){try{await issueAuthToken(env,u,'password_reset')}catch(e){/* Risposta generica per non rivelare se l'email esiste. Configurare il servizio email prima della pubblicazione. */}}
  return json({ok:true,message:'Se l’indirizzo è registrato e il servizio email è attivo, riceverai un link per reimpostare la password.'});
 }
 if(p==='/api/reset-password'&&m==='POST'){
  if(await rateLimited(req,env,'reset-password',8))return json({error:'Troppi tentativi. Richiedi un nuovo link più tardi.'},429);
  const b=await body(req),token=String(b.token||''),password=String(b.password||'');
  if(token.length<20||password.length<10)return json({error:'Link non valido o password troppo corta (minimo 10 caratteri)'},400);
  const t=await env.DB.prepare("SELECT id,user_id FROM auth_tokens WHERE token_hash=? AND purpose='password_reset' AND expires_at>?").bind(await sha(token),Date.now()).first();
  if(!t)return json({error:'Link scaduto o non valido. Richiedi un nuovo link.'},400);
  const salt=uid(),hash=await passwordHash(password,salt);
  await env.DB.prepare('UPDATE users SET password_hash=?,password_salt=? WHERE id=?').bind(hash,salt,t.user_id).run();
  await env.DB.prepare('DELETE FROM auth_tokens WHERE user_id=?').bind(t.user_id).run();
  await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(t.user_id).run();
  return json({ok:true,message:'Password aggiornata. Ora puoi accedere.'},200,{'set-cookie':cookie('mpl_session','','Max-Age=0')});
 }
 if(p==='/api/verify-email'&&m==='POST'){
  if(await rateLimited(req,env,'verify-email',12))return json({error:'Troppi tentativi. Riprova più tardi.'},429);
  const b=await body(req),token=String(b.token||'');
  if(token.length<20)return json({error:'Link non valido'},400);
  const t=await env.DB.prepare("SELECT id,user_id FROM auth_tokens WHERE token_hash=? AND purpose='email_verify' AND expires_at>?").bind(await sha(token),Date.now()).first();
  if(!t)return json({error:'Link scaduto o non valido'},400);
  const u=await env.DB.prepare('SELECT email FROM users WHERE id=?').bind(t.user_id).first();
  await env.DB.prepare('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=?').bind(t.user_id).run();
  await env.DB.prepare('UPDATE quotes SET user_id=? WHERE user_id IS NULL AND lower(customer_email)=lower(?)').bind(t.user_id,u.email).run();
  await env.DB.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose='email_verify'").bind(t.user_id).run();
  return json({ok:true,message:'Email verificata. I preventivi precedenti associati a questo indirizzo sono ora nel tuo account.'});
 }
 if(p==='/api/login'&&m==='POST'){if(await rateLimited(req,env,'login',10))return json({error:'Troppi tentativi di accesso. Riprova tra 15 minuti.'},429);const b=await body(req),u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind((b.email||'').toLowerCase()).first();if(!u||await passwordHash(b.password||'',u.password_salt)!==u.password_hash)return json({error:'Email o password non corretti'},401);const token=uid()+uid(),expires=Date.now()+30*86400000;await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha(token),u.id,expires).run();return json({ok:true,user:{id:u.id,name:u.name,email:u.email,role:u.role}},200,{'set-cookie':cookie('mpl_session',token,`Max-Age=${30*86400}`)});}
 if(p==='/api/logout'&&m==='POST'){const u=await currentUser(req,env);const token=(req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('mpl_session='))?.slice(12);if(token)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(token)).run();return json({ok:true},200,{'set-cookie':cookie('mpl_session','', 'Max-Age=0')});}
 if(p==='/api/me'){return json({user:await currentUser(req,env)});}
 if(p==='/api/profile'&&m==='GET'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per continuare'},401);const profile=await env.DB.prepare('SELECT id,name,email,phone,address,created_at FROM users WHERE id=?').bind(u.id).first();return json({profile});}
 if(p==='/api/profile'&&m==='PATCH'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per continuare'},401);const b=await body(req);const name=String(b.name??'').trim(),phone=String(b.phone??'').trim(),address=String(b.address??'').trim();if(name.length<2||name.length>100)return json({error:'Il nome deve contenere da 2 a 100 caratteri'},400);if(phone.length>40||address.length>240)return json({error:'Telefono o indirizzo troppo lungo'},400);await env.DB.prepare('UPDATE users SET name=?,phone=?,address=? WHERE id=?').bind(name,phone,address,u.id).run();return json({ok:true,profile:{id:u.id,name,email:u.email,phone,address}});}
 if(p==='/api/notifications'&&m==='GET'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per continuare'},401);const rows=await env.DB.prepare('SELECT id,type,title,message,quote_id,is_read,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(u.id).all();return json({notifications:rows.results});}
 if(p.startsWith('/api/notifications/')&&m==='POST'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per continuare'},401);const id=p.split('/').pop();await env.DB.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').bind(id,u.id).run();return json({ok:true});}
 if(p==='/api/catalog'&&m==='GET'){const cats=await env.DB.prepare('SELECT * FROM categories WHERE active=1 ORDER BY sort_order,name').all();const prods=await env.DB.prepare('SELECT p.*,c.name category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.active=1 ORDER BY p.featured DESC,p.name').all();const vars=await env.DB.prepare('SELECT v.* FROM variants v JOIN products p ON p.id=v.product_id WHERE p.active=1 ORDER BY v.color,v.size').all();return json({categories:cats.results,products:prods.results.map(x=>({...x,variants:vars.results.filter(v=>v.product_id===x.id)}))});}
 if(p==='/api/settings'&&m==='GET'){const r=await env.DB.prepare('SELECT key,value FROM settings').all();return json(Object.fromEntries(r.results.map(x=>[x.key,x.value])));}
 if(p.startsWith('/api/file/')&&m==='GET'){const key=decodeURIComponent(p.slice(10));if(key.includes('..')||(!key.startsWith('products/')&&!key.startsWith('artwork/')))return new Response('Not found',{status:404});if(key.startsWith('artwork/')){const u=await currentUser(req,env);if(!u)return json({error:'Accesso richiesto'},401);const owned=admin(u)?true:!!(await env.DB.prepare('SELECT qi.id FROM quote_items qi JOIN quotes q ON q.id=qi.quote_id WHERE qi.artwork_key=? AND q.user_id=? LIMIT 1').bind(key,u.id).first());if(!owned)return new Response('Not found',{status:404});}const obj=await env.DB.prepare('SELECT content_type,data FROM stored_files WHERE file_key=?').bind(key).first();if(!obj)return new Response('Not found',{status:404});return new Response(obj.data,{headers:{'content-type':obj.content_type||'application/octet-stream','cache-control':key.startsWith('products/')?'public, max-age=86400':'private, no-store','content-disposition':'inline','x-content-type-options':'nosniff'}});}
 if(p==='/api/quotes'&&m==='POST'){if(await rateLimited(req,env,'quote',8))return json({error:'Troppe richieste di preventivo. Riprova tra 15 minuti.'},429);const u=await currentUser(req,env),b=await body(req,8*1024*1024);if(!b.customer_name?.trim()||!/^\S+@\S+\.\S+$/.test(b.customer_email||'')||!Array.isArray(b.items)||!b.items.length||b.items.length>30)return json({error:'Controlla i dati cliente e gli articoli richiesti'},400);const paymentMethod=['bonifico','paypal','da_concordare'].includes(b.payment_method)?b.payment_method:'da_concordare';let subtotal=0;const items=[];for(const it of b.items){const product=await env.DB.prepare('SELECT id,code,name,price FROM products WHERE id=? AND active=1').bind(it.product_id).first();if(!product)return json({error:'Prodotto non disponibile'},400);const rawQty=Number(it.quantity);if(!Number.isInteger(rawQty)||rawQty<1||rawQty>999)return json({error:'Quantità non valida per '+product.name},400);const q=rawQty,unit=product.price===null?null:Number(product.price),nameRate=Math.max(0,Number((await env.DB.prepare("SELECT value FROM settings WHERE key='name_price'").first())?.value??1.5)),numberRate=Math.max(0,Number((await env.DB.prepare("SELECT value FROM settings WHERE key='number_price'").first())?.value??2)),personalization=((it.name_customization?nameRate:0)+(it.number_customization?numberRate:0))*q,line=unit===null?null:(unit*q)+personalization;if(line!==null)subtotal+=line;items.push({...it,product,q,unit,line,personalization,nameRate,numberRate});}const pricePending=items.some(x=>x.unit===null),qty=items.reduce((a,x)=>a+x.q,0),cfg=await env.DB.prepare("SELECT key,value FROM settings WHERE key IN ('discount_threshold','discount_percent','promo_amount_threshold','promo_amount_percent')").all(),settings=Object.fromEntries(cfg.results.map(x=>[x.key,Number(x.value)])),threshold=Math.max(1,settings.discount_threshold||5),percent=Math.max(0,Math.min(50,settings.discount_percent??5)),qtyDiscount=qty>=threshold?subtotal*percent/100:0,promoThreshold=Math.max(0,Number(settings.promo_amount_threshold??150)),promoPercent=Math.max(0,Math.min(50,settings.promo_amount_percent??10)),promoDiscount=subtotal>=promoThreshold&&promoThreshold>0?subtotal*promoPercent/100:0,discount=Math.max(qtyDiscount,promoDiscount),discountReason=promoDiscount>qtyDiscount?'promo_importo':qtyDiscount>0?'quantita':'nessuno',total=subtotal-discount,id=uid();for(const x of items){x.artwork_key=x.artwork?await filePut(env,x.artwork,'artwork'):null;}await env.DB.prepare('INSERT INTO quotes(id,user_id,customer_name,customer_email,customer_phone,subtotal,discount,total,price_pending,notes,payment_method) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,u?.id||null,b.customer_name.trim(),b.customer_email.trim(),b.customer_phone||'',subtotal,discount,total,pricePending?1:0,b.notes||'',paymentMethod).run();for(const x of items){await env.DB.prepare('INSERT INTO quote_items(id,quote_id,product_id,product_code,product_name,color,size,quantity,unit_price,print_front,print_back,artwork_key,notes,line_total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(uid(),id,x.product.id,x.product.code,x.product.name,x.color||'',x.size||'',x.q,x.unit,x.print_front?1:0,x.print_back?1:0,x.artwork_key,[x.notes||'',x.name_customization?'Nome personalizzato (+€ '+x.nameRate.toFixed(2)+' cad.)':'',x.number_customization?'Numero personalizzato (+€ '+x.numberRate.toFixed(2)+' cad.)':''].filter(Boolean).join(' · '),x.line).run();}const admins=await env.DB.prepare("SELECT id FROM users WHERE role='admin'").all();for(const a of admins.results)await notify(env,a.id,'nuovo_preventivo','Nuova richiesta di preventivo',`Richiesta ${id} da ${b.customer_name.trim()}`,id);if(u)await notify(env,u.id,'preventivo_creato','Richiesta ricevuta','La tua richiesta è stata registrata. Ti aggiorneremo sullo stato del preventivo.',id);return json({ok:true,id,subtotal,discount,total:pricePending?null:total,price_pending:pricePending,discount_applied:discount>0,discount_reason:discountReason});}
 if(p==='/api/quotes'&&m==='GET'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per continuare'},401);const rows=admin(u)?await env.DB.prepare('SELECT * FROM quotes ORDER BY created_at DESC').all():await env.DB.prepare('SELECT * FROM quotes WHERE user_id=? ORDER BY created_at DESC').bind(u.id).all();return json({quotes:rows.results});}
 if(p.startsWith('/api/quotes/')&&p.endsWith('/accept')&&m==='POST'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per accettare il preventivo'},401);const id=p.split('/').slice(-2,-1)[0],q=await env.DB.prepare('SELECT id,user_id,status,price_pending,payment_method FROM quotes WHERE id=?').bind(id).first();if(!q||(!admin(u)&&q.user_id!==u.id))return json({error:'Preventivo non trovato'},404);if(q.price_pending)return json({error:'Il preventivo deve essere completato dall’amministratore prima dell’accettazione'},409);if(!['Nuovo','Inviato','In attesa di conferma'].includes(q.status))return json({error:'Questo preventivo non è più accettabile'},409);const paymentStatus=q.payment_method==='da_concordare'?'non_richiesto':'in_attesa';await env.DB.prepare("UPDATE quotes SET status='Accettato',payment_status=?,accepted_at=CURRENT_TIMESTAMP WHERE id=?").bind(paymentStatus,id).run();const admins=await env.DB.prepare("SELECT id FROM users WHERE role='admin'").all();for(const a of admins.results)await notify(env,a.id,'preventivo_accettato','Preventivo accettato',`Il cliente ha accettato il preventivo ${id}`,id);return json({ok:true,id,status:'Accettato',payment_status:paymentStatus});}
 if(p.startsWith('/api/quotes/')&&p.endsWith('/payment-notice')&&m==='POST'){const u=await currentUser(req,env);if(!u)return json({error:'Accedi per segnalare il pagamento'},401);const id=p.split('/').slice(-2,-1)[0],q=await env.DB.prepare('SELECT id,user_id,status,payment_status,payment_method,price_pending FROM quotes WHERE id=?').bind(id).first();if(!q||(!admin(u)&&q.user_id!==u.id))return json({error:'Preventivo non trovato'},404);if(q.status!=='Accettato'||q.price_pending)return json({error:'Puoi segnalare il pagamento solo per un preventivo accettato con importo definito'},409);if(q.payment_status!=='in_attesa')return json({error:'Il pagamento non risulta in attesa o è già stato segnalato'},409);await env.DB.prepare("UPDATE quotes SET payment_status='segnalato_cliente' WHERE id=? AND payment_status='in_attesa'").bind(id).run();const admins=await env.DB.prepare("SELECT id FROM users WHERE role='admin'").all();for(const a of admins.results)await notify(env,a.id,'pagamento_segnalato','Pagamento segnalato dal cliente',`Il cliente ${q.customer_name||'ha'} ha segnalato il pagamento del preventivo ${id}. Verifica l’accredito prima di confermarlo.`,id);return json({ok:true,id,payment_status:'segnalato_cliente',message:'Segnalazione inviata. Il pagamento sarà confermato dopo la verifica dell’amministratore.'});}
 if(p.startsWith('/api/quotes/')&&m==='GET'){const u=await currentUser(req,env);if(!u)return json({error:'Accesso richiesto'},401);const id=p.split('/').pop(),q=await env.DB.prepare('SELECT * FROM quotes WHERE id=?').bind(id).first();if(!q||(!admin(u)&&q.user_id!==u.id))return json({error:'Preventivo non trovato'},404);const items=await env.DB.prepare('SELECT * FROM quote_items WHERE quote_id=?').bind(id).all();return json({quote:q,items:items.results});}
 if(p.startsWith('/api/admin/')||p==='/api/admin/products'||p==='/api/admin/categories'||p==='/api/admin/quotes'){const u=await currentUser(req,env);if(!admin(u))return json({error:'Solo amministratore'},403);
  if(p==='/api/admin/categories'&&m==='GET'){const r=await env.DB.prepare('SELECT * FROM categories ORDER BY sort_order,name').all();return json({categories:r.results});}
  if(p==='/api/admin/products/import'&&m==='POST'){
   const b=await body(req,2*1024*1024),rows=b.products;
   if(!Array.isArray(rows)||!rows.length||rows.length>50)return json({error:'Importa da 1 a 50 prodotti per volta'},400);
   const codes=new Set(),statements=[],created=[];
   for(let i=0;i<rows.length;i++){
    const x=rows[i];
    if(!x||typeof x.code!=='string'||!x.code.trim()||typeof x.name!=='string'||!x.name.trim())return json({error:`Prodotto ${i+1}: codice e nome sono obbligatori`},400);
    const code=x.code.trim(),name=x.name.trim();
    if(codes.has(code.toLowerCase()))return json({error:`Codice duplicato nel file: ${code}`},400);
    codes.add(code.toLowerCase());
    if(x.price!==null&&x.price!==''&&x.price!==undefined&&(!Number.isFinite(Number(x.price))||Number(x.price)<0))return json({error:`Prezzo non valido per ${code}`},400);
    if(x.variants!==undefined&&!Array.isArray(x.variants))return json({error:`Le varianti di ${code} devono essere un elenco`},400);
    const variants=x.variants||[];if(variants.length>250)return json({error:`Troppe varianti per ${code}`},400);
    const seen=new Set();for(const v of variants){if(!v||typeof v.color!=='string'||typeof v.size!=='string'||!v.color.trim()||!v.size.trim())return json({error:`Colore e taglia obbligatori per ogni variante di ${code}`},400);const k=v.color.trim().toLowerCase()+'|'+v.size.trim().toLowerCase();if(seen.has(k))return json({error:`Variante duplicata per ${code}: ${v.color}/${v.size}`},400);seen.add(k);if(v.stock!==undefined&&v.stock!==null&&v.stock!==''&&(!Number.isInteger(Number(v.stock))||Number(v.stock)<0))return json({error:`Disponibilità non valida per ${code}`},400);}
    const id=typeof x.id==='string'&&x.id.trim()?x.id.trim():uid();
    statements.push(env.DB.prepare(`INSERT INTO products(id,category_id,code,name,description,image_key,price,active,featured) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET category_id=COALESCE(excluded.category_id,products.category_id),name=excluded.name,description=CASE WHEN excluded.description='' THEN products.description ELSE excluded.description END,image_key=COALESCE(excluded.image_key,products.image_key),price=COALESCE(excluded.price,products.price),active=CASE WHEN ?=1 THEN excluded.active ELSE products.active END,featured=CASE WHEN ?=1 THEN excluded.featured ELSE products.featured END,updated_at=CURRENT_TIMESTAMP`).bind(id,x.category_id||null,code,name,String(x.description||''),x.image_key||null,x.price===''||x.price===undefined||x.price===null?null:Number(x.price),x.active===true?1:0,x.featured?1:0,x.active!==undefined?1:0,x.featured!==undefined?1:0));
    created.push({code,variants});
   }
   // Esegui prima gli upsert dei prodotti, poi risolvi gli ID effettivi tramite codice.
   await env.DB.batch(statements);
   for(const item of created){
    const product=await env.DB.prepare('SELECT id FROM products WHERE code=?').bind(item.code).first();
    if(!product)throw Error(`Importazione non riuscita per ${item.code}`);
    if(item.variants.length){
     // Import incrementale: non cancellare mai varianti già presenti.
     for(const v of item.variants){
      const color=v.color.trim(),size=v.size.trim();
      const existing=await env.DB.prepare('SELECT id FROM variants WHERE product_id=? AND color=? AND size=? LIMIT 1').bind(product.id,color,size).first();
      if(!existing)await env.DB.prepare('INSERT INTO variants(id,product_id,color,size,stock,image_key) VALUES(?,?,?,?,?,?)').bind(uid(),product.id,color,size,v.stock===undefined||v.stock===null||v.stock===''?null:Number(v.stock),v.image_key||null).run();
     }
    }
   }
   return json({ok:true,imported:created.length,variants:created.reduce((n,x)=>n+x.variants.length,0),codes:created.map(x=>x.code)});
  }
  if(p==='/api/admin/products'&&m==='POST'){const b=await body(req);if(!b.code||!b.name)return json({error:'Codice e nome obbligatori'},400);const id=b.id||uid();await env.DB.prepare('INSERT INTO products(id,category_id,code,name,description,image_key,price,active,featured) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id,code=excluded.code,name=excluded.name,description=excluded.description,image_key=excluded.image_key,price=excluded.price,active=excluded.active,featured=excluded.featured,updated_at=CURRENT_TIMESTAMP').bind(id,b.category_id||null,b.code,b.name,b.description||'',b.image_key||null,b.price===''||b.price===undefined?null:Number(b.price),b.active===false?0:1,b.featured?1:0).run();if(Array.isArray(b.variants)){await env.DB.prepare('DELETE FROM variants WHERE product_id=?').bind(id).run();for(const v of b.variants)await env.DB.prepare('INSERT INTO variants(id,product_id,color,size,stock,image_key) VALUES(?,?,?,?,?,?)').bind(uid(),id,v.color||'',v.size||'',v.stock??null,v.image_key||null).run();}return json({ok:true,id});}
  if(p.startsWith('/api/admin/products/')&&m==='DELETE'){await env.DB.prepare('UPDATE products SET active=0 WHERE id=?').bind(p.split('/').pop()).run();return json({ok:true});}
  if(p==='/api/admin/categories'&&m==='POST'){const b=await body(req),id=b.id||uid();if(!b.name?.trim())return json({error:'Nome categoria obbligatorio'},400);await env.DB.prepare('INSERT INTO categories(id,name,slug,sort_order,active) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,slug=excluded.slug,sort_order=excluded.sort_order,active=excluded.active').bind(id,b.name.trim(),b.slug||b.name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),Number(b.sort_order)||0,b.active===false?0:1).run();return json({ok:true,id});}
  if(p==='/api/admin/customers'&&m==='GET'){
   const term=String(url.searchParams.get('q')||'').trim().slice(0,100),like=`%${term}%`;
   const r=await env.DB.prepare(`SELECT u.id,u.name,u.email,u.phone,u.address,u.email_verified_at,u.created_at,
    COUNT(q.id) AS quote_count,COALESCE(SUM(CASE WHEN q.price_pending=0 THEN q.total ELSE 0 END),0) AS quoted_total,
    MAX(q.created_at) AS last_quote_at
    FROM users u LEFT JOIN quotes q ON q.user_id=u.id
    WHERE u.role='customer' AND (?='' OR u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)
    GROUP BY u.id ORDER BY last_quote_at DESC,u.created_at DESC LIMIT 200`).bind(term,like,like,like).all();
   return json({customers:r.results});
  }
  if(p.startsWith('/api/admin/customers/')&&m==='GET'){
   const id=decodeURIComponent(p.split('/').pop());
   const customer=await env.DB.prepare("SELECT id,name,email,phone,address,email_verified_at,created_at FROM users WHERE id=? AND role='customer'").bind(id).first();
   if(!customer)return json({error:'Cliente non trovato'},404);
   const quotes=await env.DB.prepare('SELECT id,status,subtotal,discount,total,price_pending,payment_method,payment_status,created_at FROM quotes WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(id).all();
   return json({customer,quotes:quotes.results});
  }
  if(p==='/api/admin/quotes'&&m==='GET'){const r=await env.DB.prepare('SELECT * FROM quotes ORDER BY created_at DESC').all();return json({quotes:r.results});}
  if(p.startsWith('/api/admin/quotes/')&&p.endsWith('/fulfillment')&&m==='PATCH'){
   const b=await body(req),id=p.split('/').slice(-2,-1)[0];
   const allowed=['in_attesa','in_lavorazione','in_preparazione','spedito','consegnato','annullato'];
   if(!allowed.includes(b.fulfillment_status))return json({error:'Stato ordine non valido'},400);
   const q=await env.DB.prepare('SELECT id,user_id,status FROM quotes WHERE id=?').bind(id).first();
   if(!q)return json({error:'Ordine non trovato'},404);
   if(q.status!=='Accettato'&&b.fulfillment_status!=='annullato')return json({error:'La gestione dell’ordine è disponibile dopo l’accettazione del preventivo'},409);
   const carrier=String(b.shipping_carrier||'').trim().slice(0,80),tracking=String(b.tracking_code||'').trim().slice(0,100);
   if(b.fulfillment_status==='spedito'&&(!carrier||!tracking))return json({error:'Inserisci corriere e codice di tracciamento prima di segnare l’ordine come spedito'},400);
   await env.DB.prepare(`UPDATE quotes SET fulfillment_status=?,shipping_carrier=?,tracking_code=?,shipped_at=CASE WHEN ?='spedito' THEN COALESCE(shipped_at,CURRENT_TIMESTAMP) WHEN ? IN ('in_lavorazione','in_preparazione','in_attesa') THEN NULL ELSE shipped_at END,delivered_at=CASE WHEN ?='consegnato' THEN COALESCE(delivered_at,CURRENT_TIMESTAMP) WHEN ?!='consegnato' THEN NULL ELSE delivered_at END,fulfillment_updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(b.fulfillment_status,carrier,tracking,b.fulfillment_status,b.fulfillment_status,b.fulfillment_status,b.fulfillment_status,id).run();
   if(q.user_id){const labels={in_attesa:'In attesa di lavorazione',in_lavorazione:'In lavorazione',in_preparazione:'In preparazione',spedito:'Spedito',consegnato:'Consegnato',annullato:'Annullato'};const extra=b.fulfillment_status==='spedito'?` Corriere: ${carrier}. Tracking: ${tracking}.`:'';await notify(env,q.user_id,'avanzamento_ordine','Aggiornamento ordine',`Il tuo ordine ${id}: ${labels[b.fulfillment_status]}.${extra}`,id);}
   return json({ok:true,id,fulfillment_status:b.fulfillment_status,shipping_carrier:carrier,tracking_code:tracking});
  }
  if(p.startsWith('/api/admin/quotes/')&&m==='PATCH'){
   const b=await body(req),id=p.split('/').pop();
   const allowedStatuses=['Nuovo','In lavorazione','Inviato','In attesa di conferma','Accettato','Rifiutato','Completato','Annullato'];
   const allowedPayments=['non_richiesto','in_attesa','segnalato_cliente','verificato','rifiutato','rimborsato'];
   if(b.status!==undefined&&!allowedStatuses.includes(b.status))return json({error:'Stato preventivo non valido'},400);
   if(b.payment_status!==undefined&&!allowedPayments.includes(b.payment_status))return json({error:'Stato pagamento non valido'},400);
   if(b.status===undefined&&b.payment_status===undefined)return json({error:'Nessuna modifica richiesta'},400);
   const exists=await env.DB.prepare('SELECT id,status,payment_status,payment_method,price_pending FROM quotes WHERE id=?').bind(id).first();
   if(!exists)return json({error:'Preventivo non trovato'},404);
   if(b.payment_status!==undefined){
    const current=exists.payment_status||'non_richiesto',next=b.payment_status;
    if(['in_attesa','segnalato_cliente','verificato','rimborsato'].includes(next)&&exists.status!=='Accettato')return json({error:'Il pagamento può essere gestito soltanto dopo l’accettazione del preventivo'},409);
    if(next==='in_attesa'&&exists.payment_method==='da_concordare')return json({error:'Prima concorda il metodo di pagamento con il cliente'},409);
    if(next==='segnalato_cliente'&&current!=='in_attesa')return json({error:'Il pagamento può essere segnalato solo quando è in attesa'},409);
    if(next==='verificato'&&!['in_attesa','segnalato_cliente'].includes(current))return json({error:'Puoi verificare soltanto un pagamento in attesa o segnalato'},409);
    if(next==='rifiutato'&&!['in_attesa','segnalato_cliente'].includes(current))return json({error:'Puoi rifiutare soltanto un pagamento in attesa o segnalato'},409);
    if(next==='rimborsato'&&current!=='verificato')return json({error:'Puoi registrare un rimborso soltanto dopo aver verificato il pagamento'},409);
    if(next==='verificato'&&exists.price_pending)return json({error:'Non puoi verificare un pagamento con prezzi ancora da confermare'},409);
   }
   if(b.status!==undefined)await env.DB.prepare('UPDATE quotes SET status=? WHERE id=?').bind(b.status,id).run();
   if(b.payment_status!==undefined){
    const ref=String(b.payment_reference||'').slice(0,120);
    await env.DB.prepare("UPDATE quotes SET payment_status=?,payment_reference=?,payment_verified_at=CASE WHEN ?='verificato' THEN CURRENT_TIMESTAMP WHEN ? IN ('rifiutato','rimborsato') THEN NULL ELSE payment_verified_at END WHERE id=?").bind(b.payment_status,ref,b.payment_status,b.payment_status,id).run();
   }
   const quoteOwner=await env.DB.prepare('SELECT user_id FROM quotes WHERE id=?').bind(id).first();if(quoteOwner?.user_id){if(b.status!==undefined)await notify(env,quoteOwner.user_id,'stato_preventivo','Aggiornamento preventivo',`Il preventivo ${id} è ora: ${b.status}`,id);if(b.payment_status!==undefined)await notify(env,quoteOwner.user_id,'stato_pagamento','Aggiornamento pagamento',`Lo stato del pagamento è: ${b.payment_status}`,id);}return json({ok:true,id,status:b.status,payment_status:b.payment_status});
  }
  if(p==='/api/admin/settings'&&m==='POST'){const b=await body(req),allowed=['business_email','whatsapp_number','discount_threshold','discount_percent','promo_amount_threshold','promo_amount_percent','snow_enabled','business_phone','business_address','business_tax_id','bank_beneficiary','bank_name','bank_iban','bank_reason','paypal_url','name_price','number_price'];for(const [k,v] of Object.entries(b)){if(!allowed.includes(k))continue;if(k==='discount_threshold'&&(!Number.isInteger(Number(v))||Number(v)<1||Number(v)>999))return json({error:'Soglia sconto non valida'},400);if(k==='discount_percent'&&(!Number.isFinite(Number(v))||Number(v)<0||Number(v)>50))return json({error:'Percentuale sconto non valida (0-50)'},400);if(['promo_amount_percent'].includes(k)&&(!Number.isFinite(Number(v))||Number(v)<0||Number(v)>50))return json({error:'Percentuale promozione non valida (0-50)'},400);if(k==='promo_amount_threshold'&&(!Number.isFinite(Number(v))||Number(v)<0||Number(v)>100000))return json({error:'Soglia promozione non valida'},400);if(k==='paypal_url'&&v&&!/^https:\/\//i.test(String(v)))return json({error:'Il link PayPal deve iniziare con https://'},400);if(['name_price','number_price'].includes(k)&&(!Number.isFinite(Number(v))||Number(v)<0||Number(v)>100))return json({error:'Prezzo personalizzazione non valido'},400);await env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k,String(v)).run();}return json({ok:true});}
  if(p==='/api/admin/image/delete'&&m==='POST'){
   const b=await body(req,4096),key=String(b.key||'');
   if(!/^products\/[a-f0-9-]+\.(png|jpg|webp)$/i.test(key))return json({error:'Immagine non valida'},400);
   const used=await env.DB.prepare('SELECT 1 AS used FROM products WHERE image_key=? UNION ALL SELECT 1 AS used FROM variants WHERE image_key=? UNION ALL SELECT 1 AS used FROM categories WHERE image_key=? LIMIT 1').bind(key,key,key).first();
   if(used)return json({error:'Immagine ancora associata a un prodotto, variante o categoria'},409);
   await env.DB.prepare('DELETE FROM stored_files WHERE file_key=?').bind(key).run();return json({ok:true,key});
  }
  if(p==='/api/admin/upload'&&m==='POST'){if(await rateLimited(req,env,'upload',40))return json({error:'Troppi caricamenti. Riprova tra 15 minuti.'},429);const b=await body(req,7*1024*1024);if(!['products','artwork'].includes(b.folder))return json({error:'Cartella di destinazione non valida'},400);if(typeof b.file!=='string')return json({error:'File mancante'},400);const key=await filePut(env,b.file,b.folder);return json({key,url:'/api/file/'+encodeURIComponent(key)});}
 }
 return json({error:'Endpoint non trovato'},404);
}
export default {async fetch(req,env){try{const u=new URL(req.url);if(u.pathname.startsWith('/api/'))return await route(req,env);return env.ASSETS.fetch(req);}catch(e){const msg=e?.message||'Errore interno';return json({error:msg==='Richiesta troppo grande'||msg==='Formato richiesta non valido'?msg:'Errore interno'},msg==='Richiesta troppo grande'?413:msg==='Formato richiesta non valido'?400:500);}}};
