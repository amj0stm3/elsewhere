import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync, spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {gzipSync} from 'node:zlib';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cache=path.join(root,'work/geodata'), out=path.join(root,'public/data');
await fs.mkdir(cache,{recursive:true}); await fs.mkdir(out,{recursive:true});
async function download(url,name){
 const target=path.join(cache,name);
 try { await fs.access(target); } catch {
  console.log('Downloading',name);
  // curl follows the host proxy configuration and retries transient failures.
  execFileSync('curl',['--fail','--location','--retry','3','--max-time','240','--silent','--show-error',url,'-o',target+'.part'],{stdio:'inherit'});
  await fs.rename(target+'.part',target);
 }
 return target;
}
function rows(archive,member){ return execFileSync('unzip',['-p',archive,member],{maxBuffer:256*1024*1024,encoding:'utf8'}).trimEnd().split('\n').map(s=>s.split('\t')); }
async function write(name,data){const raw=Buffer.from(JSON.stringify(data)); await fs.writeFile(path.join(out,name),raw); return {bytes:raw.length,gzipBytes:gzipSync(raw).length};}
const cities=new Map();
for(const name of ['cities5000','cities500']){
 const archive=await download(`https://download.geonames.org/export/dump/${name}.zip`,name+'.zip');
 for(const r of rows(archive,name+'.txt')){
  if(name==='cities500' && r[8]!=='RU')continue;
  cities.set(r[0],{id:'geonames:'+r[0],name:r[1],country:r[8],regionCode:r[10],lat:+r[4],lng:+r[5],aliases:[...new Set([r[1],r[2]])]});
 }
}
// GeoNames splits alternate-name subsets by country, not language.
// Stream the full source archive and retain only RU/EN names for selected IDs.
const aliases=await download('https://download.geonames.org/export/dump/alternateNamesV2.zip','alternateNamesV2.zip');
const unzip=spawn('unzip',['-p',aliases,'alternateNamesV2.txt']);
const exited=new Promise((resolve,reject)=>{unzip.on('error',reject);unzip.on('close',code=>code===0?resolve():reject(new Error('unzip failed: '+code)));});
for await(const line of createInterface({input:unzip.stdout,crlfDelay:Infinity})){
 const r=line.split('\t'),lang=r[2];
 if(!['ru','en'].includes(lang) || !cities.has(r[1]) || r[7]==='1')continue;
 const city=cities.get(r[1]);
 if(!city.aliases.includes(r[3]))city.aliases.push(r[3]);
 const field=lang==='ru'?'nameRu':'nameEn';
 if(!city[field] || r[4]==='1')city[field]=r[3];
}
await exited;
const regionFile=await download('https://download.geonames.org/export/dump/admin1CodesASCII.txt','admin1CodesASCII.txt');
const regions=new Map((await fs.readFile(regionFile,'utf8')).split('\n').map(s=>s.split('\t')).map(r=>[r[0],r[1]]));
for(const c of cities.values()){c.region=regions.get(c.country+'.'+c.regionCode)||'';delete c.regionCode;}
const worldFile=await download('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson','natural-earth-50m.geojson');
const world=JSON.parse(await fs.readFile(worldFile,'utf8')), countries=new Map();
function round(v){return Array.isArray(v)?v.map(round):typeof v==='number'?Math.round(v*1e4)/1e4:v;}
for(const f of world.features){
 const p=f.properties;
 let code=p.ISO_A2_EH||p.ISO_A2;
 if(code==='-99')code=p.WB_A2;
 if(!code || code==='-99')code=p.ADM0_A3;
 const name=p.NAME_RU||p.ADMIN||p.NAME;
 countries.set(code,{code,name,nameEn:p.ADMIN||name});
 f.properties={code,name}; f.geometry.coordinates=round(f.geometry.coordinates);
}
const info=await download('https://download.geonames.org/export/dump/countryInfo.txt','countryInfo.txt');
const display=new Intl.DisplayNames(['ru'],{type:'region'});
for(const line of (await fs.readFile(info,'utf8')).split('\n')){
 if(!line || line.startsWith('#'))continue;
 const r=line.split('\t');
 if(!countries.has(r[0]))countries.set(r[0],{code:r[0],name:display.of(r[0])||r[4],nameEn:r[4]});
}
const metrics={
 'cities.json':await write('cities.json',[...cities.values()]),
 'countries.geojson':await write('countries.geojson',world),
 'countries.json':await write('countries.json',[...countries.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru')))
};
const report={preparedAt:new Date().toISOString(),cityCount:cities.size,russiaCityCount:[...cities.values()].filter(c=>c.country==='RU').length,sizes:metrics};
await write('manifest.json',report);console.log(JSON.stringify(report,null,2));
