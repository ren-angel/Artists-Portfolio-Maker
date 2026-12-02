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
