import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8");
const admin=read("admin.html"),home=read("index.html"),embed=read("embed.html"),data=JSON.parse(read("data.json"));
const slice=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return text.slice(a,b);};
function storage(seed={}){
 const values=new Map(Object.entries(seed));
 return {values,getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
}
function fixture({local=storage(),session=storage(),failPut=false}={}){
 const e=new Map();
 const element=id=>{
   if(!e.has(id))e.set(id,{value:"",textContent:"",className:"",style:{},type:"password",classList:{add(){}}});
   return e.get(id);
 };
 const fields={"aix-current":data.aix.current,"aix-next":data.aix.next,"aix-adresse1":data.aix.adresse1,"aix-adresse2":data.aix.adresse2,"mar-current":data.marseille.current,"mar-next":data.marseille.next,"mar-adresse":data.marseille.adresse1,"mar-adresse2":data.marseille.adresse2};
 for(const [id,value] of Object.entries(fields))element(id).value=value;
 const calls=[],location={href:"admin.html"};
 const context=vm.createContext({localStorage:local,sessionStorage:session,document:{getElementById:element},location,Date,JSON,encodeURIComponent,unescape,btoa,fetch:async(url,opts)=>{
   calls.push({url,opts});assert.ok(url.startsWith("https://api.github.com/repos/"));
   return opts.method==="PUT"?{ok:!failPut,status:failPut?403:200,json:async()=>({message:"fixture publication"})}:{ok:true,status:200,json:async()=>({sha:"fixture-existing-sha"})};
 }});
 const code=[
   slice(admin,"function logout()","/* ---------------- Réglages GitHub"),
   slice(admin,"const SETTINGS_KEY","function formatLastUpdate"),
   slice(admin,"function formatLastUpdate","// Note : cette fonction"),
   slice(admin,"function toBase64Utf8","/* ---------------- Démarrage")
 ].join("\n");
 vm.runInContext(code,context);
 vm.runInContext("purgeLegacyToken()",context);
 const exec=src=>vm.runInContext(src,context);
 return {local,session,location,element,calls,exec};
}
const legacy={owner:"capgui13",repo:"QPJB13",branch:"main",path:"other.html",token:"fixture-legacy-token"};
test("old token removed on boot; non-secret settings preserved; no implicit calls",()=>{
 const local=storage({"qpjb-gh-settings":JSON.stringify({...legacy,branch:"review/test"})});
 const f=fixture({local});
 assert.deepEqual(JSON.parse(local.getItem("qpjb-gh-settings")),{owner:"capgui13",repo:"QPJB13",branch:"review/test",path:"data.json"});
 f.exec("chargerReglages()");
 assert.equal(f.element("gh-branch").value,"review/test");assert.equal(f.element("gh-token").value,"");
 assert.equal(f.calls.length,0);
});
test("explicit admin saves PAT in memory; no token survives reload; publishing mock only data.json",async()=>{
 const session=storage({"qpjb-admin-unlocked":"1","qpjb-settings-unlocked":"1"}),local=storage();
 const f=fixture({session,local});f.exec("chargerReglages()");
 f.element("gh-branch").value="review/test";f.element("gh-token").value="fixture-new-token";
 f.exec("saveSettings()");
 assert.equal(f.element("gh-token").value,"");assert.ok(!local.getItem("qpjb-gh-settings").includes("fixture-new-token"));
 await f.exec("publier()");
 assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].url,"https://api.github.com/repos/capgui13/QPJB13/contents/data.json?ref=review%2Ftest");
 assert.equal(f.calls[1].url,"https://api.github.com/repos/capgui13/QPJB13/contents/data.json");
 assert.equal(f.calls[1].opts.headers.Authorization,"Bearer fixture-new-token");
 const body=JSON.parse(f.calls[1].opts.body);assert.equal(body.sha,"fixture-existing-sha");assert.equal(body.branch,"review/test");
 const published=JSON.parse(Buffer.from(body.content,"base64").toString("utf8"));assert.deepEqual(published.aix,data.aix);assert.deepEqual(published.marseille,data.marseille);
 assert.ok(!JSON.stringify(published).includes("fixture-new-token"));assert.match(f.element("status").textContent,/Données enregistrées sur GitHub/);
 const reload=fixture({local,session});reload.exec("chargerReglages()");await reload.exec("publier()");
 assert.equal(reload.calls.length,0);assert.equal(reload.element("gh-token").value,"");
});
test("log out clears both UX locks and credentials; repo change requires explicit new token",async()=>{
 const session=storage({"qpjb-admin-unlocked":"1","qpjb-settings-unlocked":"1"}),f=fixture({session});
 f.exec("chargerReglages()");f.element("gh-token").value="fixture-token";f.exec("saveSettings()");
 f.element("gh-repo").value="another-fixture-repo";f.exec("saveSettings()");await f.exec("publier()");
 assert.equal(f.calls.length,0);
 f.element("gh-token").value="fixture-token";f.exec("saveSettings()");f.exec("logout()");
 assert.equal(session.getItem("qpjb-admin-unlocked"),null);assert.equal(session.getItem("qpjb-settings-unlocked"),null);
 assert.equal(f.element("gh-token").value,"");assert.equal(f.location.href,"index.html");
 await f.exec("publier()");assert.equal(f.calls.length,0);
});
test("GitHub refusal must not report successful publication",async()=>{
 const session=storage({"qpjb-admin-unlocked":"1","qpjb-settings-unlocked":"1"}),f=fixture({session,failPut:true});
 f.exec("chargerReglages()");f.element("gh-token").value="fixture-token";f.exec("saveSettings()");
 await f.exec("publier()");assert.match(f.element("status").textContent,/Publication refusée/);assert.equal(f.element("publish-btn").disabled,false);
});
function dateEngines(now){
 const Clock=class extends Date{constructor(...a){super(...(a.length?a:[now]));}};
 const context=vm.createContext({Date:Clock,Intl,Math,Number});
 const iso="function asISO(d){return d?String(d.getFullYear())+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'):'';}";
 const indexCode=slice(home,"function parseISO","const JOURS_NOMS").replace("function parseISO(","function parseHomeISO(").replaceAll("parseISO(bloc.","parseHomeISO(bloc.");
 const embedCode=slice(embed,"function parseISO","function render").replace("function parseISO(","function parseEmbedISO(").replaceAll("parseISO(bloc.","parseEmbedISO(bloc.");
 vm.runInContext(iso+indexCode+embedCode+slice(admin,"function dateVisibleDepuisDonnees","function synchroniserDatesVisibles")+"\nfunction isoFromDate(d){return asISO(d);}",context);
 return bloc=>{context.bloc=bloc;return Array.from(vm.runInContext("[asISO(choisirDate(bloc)),asISO(prochaineDate(bloc)),dateVisibleDepuisDonnees(bloc.current,bloc.next)]",context));};
}
test("calendar parity: published dates and 14-day recurrence, including Paris day boundary",()=>{
 const b={current:"2027-01-12",next:"2027-01-26"};
 for(const [instant,bloc,expected] of [
  ["2026-12-23T12:00:00Z",b,"2027-01-12"],
  ["2027-01-12T22:59:59Z",b,"2027-01-12"],
  ["2027-01-12T23:00:00Z",b,"2027-01-26"],
  ["2027-01-26T23:00:00Z",b,"2027-02-09"],
  ["2027-02-10T12:00:00Z",b,"2027-02-23"],
  ["2027-03-29T12:00:00Z",{current:"2027-03-16",next:"2027-03-30"},"2027-03-30"],
  ["2027-04-01T12:00:00Z",{current:"2027-03-16",next:"2027-03-30"},"2027-04-13"],
  ["2027-01-13T12:00:00Z",{current:"2027-01-12",next:"2027-02-02"},"2027-02-02"]
 ]) assert.deepEqual(dateEngines(instant)(bloc),[expected,expected,expected],instant);
});
