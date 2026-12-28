-- Run on a migrated, disposable database. All fixtures roll back.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other_site uuid := gen_random_uuid();
 page_id uuid := gen_random_uuid(); other_page uuid := gen_random_uuid();
 asset uuid := gen_random_uuid(); art uuid := gen_random_uuid(); g uuid := gen_random_uuid();
 rev uuid := gen_random_uuid(); up uuid := gen_random_uuid();
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','Artist A','fixture'),(v,v||'@example.test','Artist B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'x-'||s,'First',page_id),(other_site,v,'x-'||other_site,'Second',other_page);
 INSERT INTO pages VALUES(s,page_id,'Home','home',1,true,'[]'),(other_site,other_page,'Home','home',1,true,'[]');
 INSERT INTO assets(site_id,id,bytes,width,height,source_bytes,source_width,source_height) VALUES(s,asset,1024,16,16,1200,16,16);
 INSERT INTO artworks VALUES(s,art,asset,'Title','','',true,1);
 INSERT INTO galleries VALUES(s,g,'Prints','prints','',true,art,1);
 INSERT INTO memberships VALUES(s,g,art,1);
 BEGIN
   INSERT INTO artworks VALUES(other_site,gen_random_uuid(),asset,'Intrusion','','',false,1);
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'cross-site asset accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO pages VALUES(s,gen_random_uuid(),'Duplicate','home',2,true,'[]');
   RAISE EXCEPTION 'duplicate slug accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 INSERT INTO revisions(site_id,id,snapshot) VALUES(s,rev,'{"title":"First"}');
 INSERT INTO revision_assets VALUES(s,rev,asset);
 UPDATE sites SET published_id=rev,title='Draft edit' WHERE id=s;
 IF (SELECT snapshot->>'title' FROM revisions WHERE site_id=s AND id=rev)<>'First' THEN RAISE EXCEPTION 'snapshot changed'; END IF;
 DELETE FROM galleries WHERE site_id=s AND id=g;
 IF EXISTS(SELECT FROM memberships WHERE site_id=s) OR NOT EXISTS(SELECT FROM artworks WHERE id=art AND featured) THEN RAISE EXCEPTION 'membership cascade damaged artwork'; END IF;
 INSERT INTO uploads(id,site_id,source_bytes) VALUES(up,s,123);
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM sites WHERE owner_id=u) OR EXISTS(SELECT FROM revisions WHERE site_id=s) OR EXISTS(SELECT FROM assets WHERE site_id=s) THEN RAISE EXCEPTION 'incomplete deletion'; END IF;
 IF (SELECT count(*) FROM garbage WHERE object_key LIKE s||'/%')<>3 THEN RAISE EXCEPTION 'incomplete cleanup queue'; END IF;
 IF NOT EXISTS(SELECT FROM sites WHERE owner_id=v) THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Creator tools: requests, audience lists, scheduled chapters, client access
-- and imports. Constraints hold under retries and tenant deletion.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); s uuid := gen_random_uuid(); home uuid := gen_random_uuid();
 series uuid := gen_random_uuid(); imp uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','Artist','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'c-'||s,'Creator',home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(s,series,'Series','series',2,true,'[]');
 INSERT INTO creative_pages(site_id,page_id,kind,visible,featured,description,status,tags,fields,cover,link)
   VALUES(s,series,'comic',true,false,'','','[]','[]',NULL,'');
 IF NOT (SELECT follow FROM creative_pages WHERE site_id=s AND page_id=series) THEN RAISE EXCEPTION 'follow default'; END IF;
 BEGIN
   INSERT INTO comic_chapters(site_id,page_id,id,title,position,visible,release_local)
     VALUES(s,series,gen_random_uuid(),'Half schedule',1,true,'2030-01-01T10:00');
   RAISE EXCEPTION 'partial schedule accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- One queued message per dedupe key: retries and republishing never duplicate.
 INSERT INTO mail_outbox(site_id,dedupe_key,kind,recipient,subject,body) VALUES(s,'chapter:x:y','chapter_notice','r@example.test','s','b');
 INSERT INTO mail_outbox(site_id,dedupe_key,kind,recipient,subject,body) VALUES(s,'chapter:x:y','chapter_notice','r@example.test','s','b')
   ON CONFLICT (dedupe_key) DO NOTHING;
 IF (SELECT count(*) FROM mail_outbox WHERE dedupe_key='chapter:x:y')<>1 THEN RAISE EXCEPTION 'duplicate notice'; END IF;
 -- Lists are separate memberships; series follows need a page.
 INSERT INTO audience_members(site_id,list,page_id,email,token) VALUES(s,'club',NULL,'r@example.test','t1'),(s,'series',series,'r@example.test','t2');
 BEGIN
   INSERT INTO audience_members(site_id,list,page_id,email,token) VALUES(s,'club',NULL,'r@example.test','t3');
   RAISE EXCEPTION 'duplicate club membership accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO audience_members(site_id,list,page_id,email,token) VALUES(s,'series',NULL,'x@example.test','t4');
   RAISE EXCEPTION 'series follow without a series accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO audience_members(site_id,list,page_id,email,token) VALUES(s,'club',NULL,'Upper@example.test','t5');
   RAISE EXCEPTION 'unnormalized email accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO chapter_notices(site_id,page_id,chapter_id) VALUES(s,series,gen_random_uuid());
 INSERT INTO commission_requests(site_id,type_id,type_name,intake,name,email,description,currency)
   VALUES(s,gen_random_uuid(),'Bust','request','Client','c@example.test','A long enough description','BRL');
 BEGIN
   INSERT INTO commission_requests(site_id,type_id,type_name,intake,name,email,description,currency,status)
     VALUES(s,gen_random_uuid(),'Bust','request','Client','c@example.test','Another description','BRL','lost');
   RAISE EXCEPTION 'unknown request status accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO protected_items(site_id,kind,item_id,password_hash) VALUES(s,'page',series,NULL);
 INSERT INTO share_links(site_id,kind,item_id,token_digest) VALUES(s,'page',series,'digest-'||s);
 DELETE FROM protected_items WHERE site_id=s;
 IF EXISTS(SELECT FROM share_links WHERE site_id=s) THEN RAISE EXCEPTION 'links outlived protection'; END IF;
 INSERT INTO imports(site_id,kind,title,planned) VALUES(s,'gallery','Tmp',1) RETURNING id INTO imp;
 BEGIN
   INSERT INTO imports(site_id,kind,title,planned) VALUES(s,'gallery','Too many',201);
   RAISE EXCEPTION 'oversized import accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- Deleting the account removes every creator-tool row of its site.
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM commission_requests WHERE site_id=s) OR EXISTS(SELECT FROM audience_members WHERE site_id=s)
   OR EXISTS(SELECT FROM mail_outbox WHERE site_id=s) OR EXISTS(SELECT FROM chapter_notices WHERE site_id=s)
   OR EXISTS(SELECT FROM imports WHERE site_id=s) THEN RAISE EXCEPTION 'creator data outlived the account'; END IF;
END $$;
ROLLBACK;

-- Business planner and in-app notices (0015, 0016): tenant-safe photos that
-- survive a draft save, date and money checks, audit cascade, idempotent
-- notices and tenant deletion.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other uuid := gen_random_uuid();
 home uuid := gen_random_uuid(); other_home uuid := gen_random_uuid();
 asset uuid := gen_random_uuid(); other_asset uuid := gen_random_uuid();
 art uuid := gen_random_uuid(); other_art uuid := gen_random_uuid();
 ev uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture'),(v,v||'@example.test','B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'p-'||s,'Planner',home),(other,v,'p-'||other,'Other',other_home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(other,other_home,'Home','home',1,true,'[]');
 IF (SELECT time_zone FROM sites WHERE id=s)<>'America/Sao_Paulo' OR (SELECT time_zone_set_at FROM sites WHERE id=s) IS NOT NULL THEN
   RAISE EXCEPTION 'time zone default';
 END IF;
 INSERT INTO assets(site_id,id,bytes,width,height,source_bytes,source_width,source_height)
   VALUES(s,asset,1024,16,16,1200,16,16),(other,other_asset,1024,16,16,1200,16,16);
 INSERT INTO artworks VALUES(s,art,asset,'Booth','','',false,1),(other,other_art,other_asset,'Theirs','','',false,1);
 INSERT INTO planner_events(site_id,name,starts_on,ends_on,booth_price) VALUES(s,'Fair','2026-05-01','2026-05-03',15000) RETURNING id INTO ev;
 IF (SELECT status FROM planner_events WHERE site_id=s AND id=ev)<>'interest' OR (SELECT version FROM planner_events WHERE site_id=s AND id=ev)<>1 THEN
   RAISE EXCEPTION 'event defaults';
 END IF;
 BEGIN
   INSERT INTO planner_events(site_id,name,starts_on,ends_on) VALUES(s,'Backwards','2026-05-03','2026-05-01');
   RAISE EXCEPTION 'end before start accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,ends_on) VALUES(s,'No start','2026-05-01');
   RAISE EXCEPTION 'end without start accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,booth_price) VALUES(s,'Negative',-1);
   RAISE EXCEPTION 'negative money accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,status) VALUES(s,'Odd','maybe');
   RAISE EXCEPTION 'unknown status accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- Hours (0017): need a date and a start hour; one-day events end after they start.
 INSERT INTO planner_events(site_id,name,status,starts_on,start_time,end_time,booth_size)
   VALUES(s,'Skipped','skipped','2026-06-14','10:00','18:00','1,40x0,6');
 INSERT INTO planner_events(site_id,name,starts_on,ends_on,start_time,end_time) VALUES(s,'Night','2026-06-14','2026-06-15','20:00','02:00');
 BEGIN
   INSERT INTO planner_events(site_id,name,start_time) VALUES(s,'Hour without day','10:00');
   RAISE EXCEPTION 'hour without date accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,starts_on,end_time) VALUES(s,'End only','2026-06-14','18:00');
   RAISE EXCEPTION 'end hour without start hour accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,starts_on,start_time,end_time) VALUES(s,'Backwards hours','2026-06-14','18:00','10:00');
   RAISE EXCEPTION 'one-day end hour before start accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_events(site_id,name,booth_size) VALUES(s,'Huge',repeat('x',61));
   RAISE EXCEPTION 'long booth size accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- Photos come only from the event's own library.
 BEGIN
   INSERT INTO planner_event_photos VALUES(s,ev,other_art,0);
   RAISE EXCEPTION 'cross-site photo accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO planner_event_photos VALUES(other,ev,other_art,0);
   RAISE EXCEPTION 'photo for another tenant''s event accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO planner_event_photos VALUES(s,ev,art,0);
 -- A draft save deletes and re-inserts every artwork row: the photo stays.
 DELETE FROM artworks WHERE site_id=s;
 INSERT INTO artworks VALUES(s,art,asset,'Booth','','',false,1);
 SET CONSTRAINTS ALL IMMEDIATE;
 IF NOT EXISTS(SELECT FROM planner_event_photos WHERE site_id=s AND art_id=art) THEN RAISE EXCEPTION 'draft save removed photo'; END IF;
 SET CONSTRAINTS ALL DEFERRED;
 -- Removing the work from the library removes the photo at commit.
 DELETE FROM artworks WHERE site_id=s AND id=art;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM planner_event_photos WHERE site_id=s AND art_id=art) THEN RAISE EXCEPTION 'orphan photo kept'; END IF;
 SET CONSTRAINTS ALL DEFERRED;
 INSERT INTO planner_status_log(site_id,event_id,from_status,to_status) VALUES(s,ev,NULL,'interest');
 BEGIN
   INSERT INTO planner_status_log(site_id,event_id,from_status,to_status) VALUES(other,ev,NULL,'interest');
   RAISE EXCEPTION 'cross-site status log accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO business_visibility(site_id,module) VALUES(s,'secrets');
   RAISE EXCEPTION 'unknown business module accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO business_visibility(site_id,module,public) VALUES(s,'events',true);
 INSERT INTO reminder_rules(site_id,kind,offset_days) VALUES(s,'payment_due',2);
 INSERT INTO calendar_feeds(site_id,name,scope,token_digest) VALUES(s,'Mine','private','digest-'||s);
 -- Notices are idempotent by dedupe key.
 INSERT INTO app_notices(site_id,dedupe_key,kind,title_key) VALUES(s,'rem:'||ev||':payment_due:2026-04-28:2','reminder','notice_payment_due');
 BEGIN
   INSERT INTO app_notices(site_id,dedupe_key,kind,title_key) VALUES(s,'rem:'||ev||':payment_due:2026-04-28:2','reminder','notice_payment_due');
   RAISE EXCEPTION 'duplicate notice accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 DELETE FROM planner_events WHERE site_id=s AND id=ev;
 IF EXISTS(SELECT FROM planner_status_log WHERE site_id=s) THEN RAISE EXCEPTION 'status log kept after event deletion'; END IF;
 INSERT INTO planner_events(site_id,name) VALUES(s,'Second');
 -- Deleting the account removes the whole tenant and nothing of the other.
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM planner_events WHERE site_id=s) OR EXISTS(SELECT FROM app_notices WHERE site_id=s)
   OR EXISTS(SELECT FROM business_visibility WHERE site_id=s) OR EXISTS(SELECT FROM reminder_rules WHERE site_id=s)
   OR EXISTS(SELECT FROM calendar_feeds WHERE site_id=s) THEN
   RAISE EXCEPTION 'incomplete planner deletion';
 END IF;
 IF NOT EXISTS(SELECT FROM artworks WHERE site_id=other) THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Ledger and private files (0018, 0019): money checks, tenant-safe event
-- links that clear on event deletion, unique source keys, immutable store
-- entries that still go with the tenant, files queued for garbage.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other uuid := gen_random_uuid();
 home uuid := gen_random_uuid(); other_home uuid := gen_random_uuid();
 ev uuid; other_ev uuid; entry uuid; locked uuid; file uuid := gen_random_uuid();
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture'),(v,v||'@example.test','B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'l-'||s,'Ledger',home),(other,v,'l-'||other,'Other',other_home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(other,other_home,'Home','home',1,true,'[]');
 INSERT INTO planner_events(site_id,name) VALUES(s,'Fair') RETURNING id INTO ev;
 INSERT INTO planner_events(site_id,name) VALUES(other,'Theirs') RETURNING id INTO other_ev;
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,event_id) VALUES(s,'sale','2026-06-14',2500,ev) RETURNING id INTO entry;
 IF (SELECT channel FROM ledger_entries WHERE site_id=s AND id=entry)<>'other' OR (SELECT source FROM ledger_entries WHERE site_id=s AND id=entry)<>'manual' THEN
   RAISE EXCEPTION 'ledger defaults';
 END IF;
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount) VALUES(s,'sale','2026-06-14',0);
   RAISE EXCEPTION 'zero amount accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount) VALUES(s,'gift','2026-06-14',100);
   RAISE EXCEPTION 'unknown kind accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,event_id) VALUES(s,'sale','2026-06-14',100,other_ev);
   RAISE EXCEPTION 'cross-tenant event accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source_key) VALUES(s,'expense','2026-06-14',18050,'planner:x:booth');
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source_key) VALUES(s,'expense','2026-06-14',18050,'planner:x:booth');
   RAISE EXCEPTION 'duplicate source key accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- The same key in another tenant is fine.
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source_key) VALUES(other,'expense','2026-06-14',100,'planner:x:booth');
 -- Store entries cannot change, but an event deletion clears their link.
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source,source_key,event_id)
   VALUES(s,'sale','2026-06-14',9000,'store','order:1:sale',ev) RETURNING id INTO locked;
 BEGIN
   UPDATE ledger_entries SET amount=1 WHERE site_id=s AND id=locked;
   RAISE EXCEPTION 'store entry edited';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   DELETE FROM ledger_entries WHERE site_id=s AND id=locked;
   RAISE EXCEPTION 'store entry deleted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 DELETE FROM planner_events WHERE site_id=s AND id=ev;
 IF (SELECT event_id FROM ledger_entries WHERE site_id=s AND id=locked) IS NOT NULL
   OR (SELECT event_id FROM ledger_entries WHERE site_id=s AND id=entry) IS NOT NULL THEN
   RAISE EXCEPTION 'event link not cleared';
 END IF;
 -- Attachments go with their private file, and the object is queued.
 INSERT INTO private_files(site_id,id,namespace,bytes,mime,name) VALUES(s,file,'ledger',2048,'image/webp','metric.webp');
 INSERT INTO ledger_attachments(site_id,file_id,captured_on,figures) VALUES(s,file,'2026-06-14','[{"name":"Seguidores","value":1200}]');
 BEGIN
   INSERT INTO ledger_attachments(site_id,file_id,captured_on,figures) VALUES(s,file,'2026-06-14','{}');
   RAISE EXCEPTION 'non-array figures accepted';
 EXCEPTION WHEN check_violation OR unique_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_attachments(site_id,file_id,captured_on) VALUES(other,file,'2026-06-14');
   RAISE EXCEPTION 'cross-tenant file accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 DELETE FROM private_files WHERE site_id=s AND id=file;
 IF EXISTS(SELECT FROM ledger_attachments WHERE site_id=s) THEN RAISE EXCEPTION 'attachment kept without file'; END IF;
 IF NOT EXISTS(SELECT FROM garbage WHERE object_key='private/ledger/'||s||'/'||file) THEN RAISE EXCEPTION 'private object not queued'; END IF;
 -- Deleting the account removes the tenant, store entries included.
 INSERT INTO private_files(site_id,namespace,bytes,mime,name) VALUES(s,'ledger',10,'image/webp','x.webp');
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM ledger_entries WHERE site_id=s) OR EXISTS(SELECT FROM private_files WHERE site_id=s) THEN
   RAISE EXCEPTION 'incomplete ledger deletion';
 END IF;
 IF (SELECT count(*) FROM ledger_entries WHERE site_id=other)<>1 THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Inventory (0020): balances kept only by the movement trigger and always
-- equal to the sum of movements, never negative, deltas that must match the
-- kind, append-only history, kits brought home when their event is deleted,
-- sold items kept by the ledger, links checked per tenant, tenant deletion.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other uuid := gen_random_uuid();
 home uuid := gen_random_uuid(); other_home uuid := gen_random_uuid();
 item uuid; var uuid; other_item uuid; ev uuid; m uuid; entry uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture'),(v,v||'@example.test','B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'i-'||s,'Stock',home),(other,v,'i-'||other,'Other',other_home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(other,other_home,'Home','home',1,true,'[]');
 INSERT INTO inventory_items(site_id,name) VALUES(s,'Print') RETURNING id INTO item;
 INSERT INTO inventory_variants(site_id,item_id) VALUES(s,item) RETURNING id INTO var;
 IF NOT EXISTS(SELECT FROM inventory_balances WHERE site_id=s AND variant_id=var AND stock=0) THEN RAISE EXCEPTION 'balance row not created'; END IF;
 INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away) VALUES(s,var,'receipt',10,10,0,0);
 INSERT INTO planner_events(site_id,name) VALUES(s,'Fair') RETURNING id INTO ev;
 INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away,event_id) VALUES(s,var,'to_event',4,-4,0,4,ev);
 INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away) VALUES(s,var,'adjustment',-1,-1,0,0) RETURNING id INTO m;
 -- The balance is the sum of the movements.
 IF (SELECT row(stock,reserved,away)::text FROM inventory_balances WHERE site_id=s AND variant_id=var)
    <> (SELECT row(sum(d_stock),sum(d_reserved),sum(d_away))::text FROM inventory_movements WHERE site_id=s AND variant_id=var) THEN
   RAISE EXCEPTION 'balance differs from movements';
 END IF;
 IF (SELECT stock FROM inventory_balances WHERE site_id=s AND variant_id=var)<>5 THEN RAISE EXCEPTION 'wrong stock'; END IF;
 BEGIN
   INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away) VALUES(s,var,'manual_sale',6,-6,0,0);
   RAISE EXCEPTION 'negative stock accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away) VALUES(s,var,'receipt',2,5,0,0);
   RAISE EXCEPTION 'deltas that do not match the kind accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away) VALUES(s,var,'reserve',6,0,6,0);
   RAISE EXCEPTION 'reserved above stock accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE inventory_balances SET stock=99 WHERE site_id=s AND variant_id=var;
   RAISE EXCEPTION 'balance edited directly';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE inventory_movements SET quantity=-2,d_stock=-2 WHERE site_id=s AND id=m;
   RAISE EXCEPTION 'movement edited';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   DELETE FROM inventory_movements WHERE site_id=s AND id=m;
   RAISE EXCEPTION 'movement deleted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- The kit view, then deleting the event brings the kit home.
 IF (SELECT row(sent,back,away)::text FROM event_kits WHERE site_id=s AND event_id=ev AND variant_id=var) <> '(4,0,4)' THEN
   RAISE EXCEPTION 'kit view wrong';
 END IF;
 DELETE FROM planner_events WHERE site_id=s AND id=ev;
 IF (SELECT row(stock,away)::text FROM inventory_balances WHERE site_id=s AND variant_id=var) <> '(9,0)' THEN
   RAISE EXCEPTION 'kit not brought home on event deletion';
 END IF;
 IF EXISTS(SELECT FROM inventory_movements WHERE site_id=s AND event_id IS NOT NULL) THEN RAISE EXCEPTION 'event link kept'; END IF;
 -- Cross-tenant references are refused.
 INSERT INTO inventory_items(site_id,name) VALUES(other,'Theirs') RETURNING id INTO other_item;
 BEGIN
   INSERT INTO inventory_variants(site_id,item_id) VALUES(s,other_item);
   RAISE EXCEPTION 'cross-tenant variant accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO inventory_items(site_id,name,art_id) VALUES(s,'Bad',gen_random_uuid());
   RAISE EXCEPTION 'unknown artwork accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,variant_id) VALUES(other,'sale','2026-06-14',100,var);
   RAISE EXCEPTION 'cross-tenant ledger variant accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- A sale keeps its item; a deleted ledger entry clears the movement link.
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,item_id,variant_id) VALUES(s,'sale','2026-06-14',2500,item,var) RETURNING id INTO entry;
 INSERT INTO inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away,ledger_entry_id) VALUES(s,var,'manual_sale',1,-1,0,0,entry);
 DELETE FROM ledger_entries WHERE site_id=s AND id=entry;
 IF EXISTS(SELECT FROM inventory_movements WHERE site_id=s AND ledger_entry_id IS NOT NULL) THEN RAISE EXCEPTION 'entry link kept'; END IF;
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,item_id,variant_id) VALUES(s,'sale','2026-06-14',2500,item,var);
 BEGIN
   DELETE FROM inventory_items WHERE site_id=s AND id=item;
   RAISE EXCEPTION 'sold item deleted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- SKUs are unique per tenant, case-insensitively.
 UPDATE inventory_items SET sku='PR-A4' WHERE site_id=s AND id=item;
 BEGIN
   INSERT INTO inventory_items(site_id,name,sku) VALUES(s,'Dup','pr-a4');
   RAISE EXCEPTION 'duplicate sku accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 INSERT INTO inventory_items(site_id,name,sku) VALUES(other,'Same sku elsewhere','PR-A4');
 -- Deleting the account removes the whole tenant, history included.
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM inventory_items WHERE site_id=s) OR EXISTS(SELECT FROM inventory_movements WHERE site_id=s)
   OR EXISTS(SELECT FROM inventory_balances WHERE site_id=s) OR EXISTS(SELECT FROM ledger_entries WHERE site_id=s) THEN
   RAISE EXCEPTION 'incomplete inventory deletion';
 END IF;
 IF (SELECT count(*) FROM inventory_items WHERE site_id=other)<>2 THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Phase 5: spreadsheet imports. Rows belong to their import (and tenant),
-- imported entries keep their key unique and lose the link when the import
-- is gone, mappings are unique by name per target, and deleting the account
-- removes everything.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other uuid := gen_random_uuid();
 home uuid := gen_random_uuid(); other_home uuid := gen_random_uuid();
 imp uuid; theirs uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture'),(v,v||'@example.test','B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'m-'||s,'Sheets',home),(other,v,'m-'||other,'Other',other_home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(other,other_home,'Home','home',1,true,'[]');
 INSERT INTO ledger_imports(site_id,target,source,mapping,rows_total) VALUES(s,'entries','csv','{"columns":{}}',2) RETURNING id INTO imp;
 INSERT INTO ledger_imports(site_id,target,source,mapping,rows_total) VALUES(other,'entries','csv','{"columns":{}}',1) RETURNING id INTO theirs;
 INSERT INTO ledger_import_rows(site_id,import_id,row_no,data,outcome) VALUES(s,imp,1,'{}','ok');
 BEGIN
   INSERT INTO ledger_import_rows(site_id,import_id,row_no,data,outcome) VALUES(s,theirs,1,'{}','ok');
   RAISE EXCEPTION 'row attached to another tenant import';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_imports(site_id,target,source,mapping,rows_total) VALUES(s,'orders','csv','{}',1);
   RAISE EXCEPTION 'unknown target accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_import_rows(site_id,import_id,row_no,data,outcome,warnings) VALUES(s,imp,2,'{}','ok','{}');
   RAISE EXCEPTION 'warnings must be an array';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source,source_key,import_id) VALUES(s,'sale','2026-03-05',100,'import','import:abc:1',imp);
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source,source_key) VALUES(s,'sale','2026-03-05',100,'import','import:abc:1');
   RAISE EXCEPTION 'duplicate import key accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_entries(site_id,kind,occurred_on,amount,source,import_id) VALUES(other,'sale','2026-03-05',100,'import',imp);
   RAISE EXCEPTION 'cross-tenant import link accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 DELETE FROM ledger_imports WHERE site_id=s AND id=imp;
 IF EXISTS(SELECT FROM ledger_import_rows WHERE site_id=s) THEN RAISE EXCEPTION 'rows kept after import deleted'; END IF;
 IF NOT EXISTS(SELECT FROM ledger_entries WHERE site_id=s AND source_key='import:abc:1' AND import_id IS NULL) THEN RAISE EXCEPTION 'imported entry lost or still linked'; END IF;
 INSERT INTO ledger_mappings(site_id,name,target,mapping) VALUES(s,'Notion','events','{"columns":{}}'),(s,'Notion','items','{"columns":{}}');
 BEGIN
   INSERT INTO ledger_mappings(site_id,name,target,mapping) VALUES(s,'Notion','events','{"columns":{}}');
   RAISE EXCEPTION 'duplicate mapping name accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM ledger_imports WHERE site_id=s) OR EXISTS(SELECT FROM ledger_mappings WHERE site_id=s) OR EXISTS(SELECT FROM ledger_entries WHERE site_id=s) THEN
   RAISE EXCEPTION 'incomplete import deletion';
 END IF;
 IF NOT EXISTS(SELECT FROM ledger_imports WHERE site_id=other) THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Phase 7: the store. Order totals must add up, refunds stay within the
-- total, a coupon is a percent or an amount (never both), items belong to an
-- order of the same tenant, order numbers are unique per site, movements
-- that point at an order keep it, and deleting the account removes it all.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); v uuid := gen_random_uuid();
 s uuid := gen_random_uuid(); other uuid := gen_random_uuid();
 home uuid := gen_random_uuid(); other_home uuid := gen_random_uuid();
 o uuid; theirs uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture'),(v,v||'@example.test','B','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'m-'||s,'Store',home),(other,v,'m-'||other,'Other',other_home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]'),(other,other_home,'Home','home',1,true,'[]');
 INSERT INTO store_settings(site_id) VALUES(s);
 INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,discount_cents,shipping_cents,total_cents,currency,access_digest)
   VALUES(s,1,'Bia','b@example.test','pickup',3000,300,0,2700,'BRL','d1') RETURNING id INTO o;
 INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
   VALUES(other,1,'Cai','c@example.test','none',100,100,'BRL','d2') RETURNING id INTO theirs;
 BEGIN
   INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
     VALUES(s,2,'X','x@example.test','none',1000,900,'BRL','d3');
   RAISE EXCEPTION 'total that does not add up accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
     VALUES(s,1,'X','x@example.test','none',100,100,'BRL','d4');
   RAISE EXCEPTION 'duplicate order number accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
     VALUES(s,3,'X','x@example.test','none',100,100,'USD','d5');
   RAISE EXCEPTION 'currency outside the list accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
     VALUES(s,4,'X','x@example.test','ship',100,100,'BRL','d6');
   RAISE EXCEPTION 'shipping without an address accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE orders SET refunded_cents=2701 WHERE site_id=s AND id=o;
   RAISE EXCEPTION 'refund above the total accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO order_items(site_id,order_id,page_id,title,unit_cents,quantity) VALUES(s,o,home,'Print',1500,2);
 BEGIN
   INSERT INTO order_items(site_id,order_id,page_id,title,unit_cents,quantity) VALUES(s,theirs,home,'Print',100,1);
   RAISE EXCEPTION 'item attached to another tenant order';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
   UPDATE order_items SET refunded_cents=3001 WHERE site_id=s AND order_id=o;
   RAISE EXCEPTION 'item refund above its value accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO coupons(site_id,code,percent_bps) VALUES(s,'MOTH10',1000);
 BEGIN
   INSERT INTO coupons(site_id,code,percent_bps,amount_cents) VALUES(s,'BOTH',1000,100);
   RAISE EXCEPTION 'coupon with two discounts accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO coupons(site_id,code,amount_cents) VALUES(s,'moth10',100);
   RAISE EXCEPTION 'duplicate coupon code (any case) accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 INSERT INTO order_log(site_id,order_id,field,from_value,to_value,actor) VALUES(s,o,'payment','','awaiting','buyer');
 DELETE FROM users WHERE id=u;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM orders WHERE site_id=s) OR EXISTS(SELECT FROM order_items WHERE site_id=s) OR EXISTS(SELECT FROM coupons WHERE site_id=s)
    OR EXISTS(SELECT FROM order_log WHERE site_id=s) OR EXISTS(SELECT FROM store_settings WHERE site_id=s) THEN
   RAISE EXCEPTION 'incomplete store deletion';
 END IF;
 IF NOT EXISTS(SELECT FROM orders WHERE site_id=other) THEN RAISE EXCEPTION 'other tenant damaged'; END IF;
END $$;
ROLLBACK;

-- Phase 8: store terms. The accepted seller terms version and its time come
-- together; contact and seller details have a length limit; an order keeps
-- the buyer terms version, and orders from before 0023 have none.
BEGIN;
DO $$
DECLARE
 u uuid := gen_random_uuid(); s uuid := gen_random_uuid(); home uuid := gen_random_uuid(); o uuid;
BEGIN
 INSERT INTO users(id,email,display_name,password_hash) VALUES(u,u||'@example.test','A','fixture');
 INSERT INTO sites(id,owner_id,handle,title,home) VALUES(s,u,'t-'||s,'Store',home);
 INSERT INTO pages VALUES(s,home,'Home','home',1,true,'[]');
 INSERT INTO store_settings(site_id) VALUES(s);
 IF (SELECT terms_version_accepted IS NOT NULL OR contact_email <> '' OR seller_info <> '' FROM store_settings WHERE site_id=s) THEN
   RAISE EXCEPTION 'store settings start with terms or contact';
 END IF;
 BEGIN
   UPDATE store_settings SET terms_version_accepted='2026-12-draft' WHERE site_id=s;
   RAISE EXCEPTION 'terms version without acceptance time accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE store_settings SET terms_accepted_at=now() WHERE site_id=s;
   RAISE EXCEPTION 'acceptance time without terms version accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE store_settings SET terms_version_accepted='',terms_accepted_at=now() WHERE site_id=s;
   RAISE EXCEPTION 'empty terms version accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 UPDATE store_settings SET terms_version_accepted='2026-12-draft',terms_accepted_at=now(),contact_email='a@example.test',seller_info='A · SP' WHERE site_id=s;
 BEGIN
   UPDATE store_settings SET seller_info=repeat('x',301) WHERE site_id=s;
   RAISE EXCEPTION 'long seller details accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE store_settings SET contact_email=repeat('x',255) WHERE site_id=s;
   RAISE EXCEPTION 'long contact email accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest,terms_version)
   VALUES(s,1,'Bia','b@example.test','none',100,100,'BRL','t-'||s,'2026-12-draft') RETURNING id INTO o;
 INSERT INTO orders(site_id,number,buyer_name,buyer_email,shipping_method,subtotal_cents,total_cents,currency,access_digest)
   VALUES(s,2,'Old','o@example.test','none',100,100,'BRL','t2-'||s);
 IF (SELECT terms_version FROM orders WHERE site_id=s AND number=2) IS NOT NULL THEN RAISE EXCEPTION 'older order got a terms version'; END IF;
 BEGIN
   UPDATE orders SET terms_version=repeat('x',41) WHERE site_id=s AND id=o;
   RAISE EXCEPTION 'long buyer terms version accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
ROLLBACK;
