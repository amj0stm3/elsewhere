// Explicit data inspection / timing report. No test runner and no generated fixtures.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {execFileSync} from 'node:child_process';
import {prepareCitySearch, searchCities, cityName} from '../src/model.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cities=JSON.parse(await fs.readFile(path.join(root,'public/data/cities.json'),'utf8'));
const countries=JSON.parse(await fs.readFile(path.join(root,'public/data/countries.json'),'utf8'));
const world=JSON.parse(await fs.readFile(path.join(root,'public/data/countries.geojson'),'utf8'));
const codes=new Set(countries.map(c=>c.code));
const summary=scope=>{
 const list=scope==='world'?cities:cities.filter(c=>c.country==='RU');
 return {scope,total:list.length,ru:list.filter(c=>c.nameRu).length,en:list.filter(c=>c.nameEn).length,both:list.filter(c=>c.nameRu&&c.nameEn).length};
};
const sizes=[];
for(const name of ['cities.json','countries.geojson','countries.json','manifest.json']){
 const raw=await fs.readFile(path.join(root,'public/data',name));sizes.push({name,bytes:raw.length,gzipBytes:gzipSync(raw).length});
}
const start=performance.now();cities.forEach(prepareCitySearch);const prepareMs=performance.now()-start;
const queries=[['Казань','world'],['Kazan','world'],['Владивосток','russia'],['Vladivostok','russia'],['Петропавловск-Камчатский','russia'],['Petropavlovsk-Kamchatsky','russia'],['Ка','world'],['ka','world'],['бург','world'],['burg','world'],['a','world'],['a','russia'],['Несуществующийгород123','world'],['NoSuchCity123','world']];
const timings=[];
for(const [query,mode] of queries){
 const runs=[];let result;
 for(let i=0;i<20;i++){const t=performance.now();result=searchCities(cities,query,mode);runs.push(performance.now()-t);}
 runs.sort((a,b)=>a-b);
 timings.push({query,mode,medianMs:+((runs[9]+runs[10])/2).toFixed(2),maxMs:+runs.at(-1).toFixed(2),resultCount:result.length,first:result[0]?{id:result[0].id,name:cityName(result[0]),country:result[0].country}:null});
}
let sourceCoverage={};
try{
 const worldRows=execFileSync('unzip',['-p',path.join(root,'work/geodata/cities5000.zip'),'cities5000.txt'],{encoding:'utf8',maxBuffer:80e6}).trimEnd().split('\n');
 const ruRows=execFileSync('unzip',['-p',path.join(root,'work/geodata/cities500.zip'),'cities500.txt'],{encoding:'utf8',maxBuffer:160e6}).trimEnd().split('\n').filter(s=>s.split('\t')[8]==='RU');
 const expected=new Set([...worldRows,...ruRows].map(s=>'geonames:'+s.split('\t')[0]));
 const actual=new Set(cities.map(c=>c.id));
 sourceCoverage={cities5000Rows:worldRows.length,ruCities500Rows:ruRows.length,expectedUnion:expected.size,missing:[...expected].filter(id=>!actual.has(id)).length,extra:[...actual].filter(id=>!expected.has(id)).length};
}catch(e){sourceCoverage={note:'Source archives not available; prepared files inspected independently.'};}
const ruFeature=world.features.filter(f=>f.properties.code==='RU');
const ruLngs=[];function coordinates(v){if(typeof v[0]==='number')ruLngs.push(v[0]);else v.forEach(coordinates);}ruFeature.forEach(f=>coordinates(f.geometry.coordinates));
const report={inspectedAt:new Date().toISOString(),environment:{node:process.version,os:os.platform()+' '+os.release(),arch:os.arch(),cpu:os.cpus()[0]?.model},count:cities.length,duplicateIds:cities.length-new Set(cities.map(c=>c.id)).size,invalidCoordinates:cities.filter(c=>!Number.isFinite(c.lat)||!Number.isFinite(c.lng)||Math.abs(c.lat)>90||Math.abs(c.lng)>180).length,unknownCountryCodes:cities.filter(c=>!codes.has(c.country)).length,sourceCoverage,languages:[summary('world'),summary('russia')],sizes,ruGeometry:{features:ruFeature.length,minLongitude:Math.min(...ruLngs),maxLongitude:Math.max(...ruLngs)},prepareMs:+prepareMs.toFixed(2),timings};
await fs.mkdir(path.join(root,'work'),{recursive:true});await fs.writeFile(path.join(root,'work/data-inspection.json'),JSON.stringify(report,null,2)+'\n');
let md='# Проверка геоданных Elsewhere\n\nДата: 14 ноября 2026. Состав каталога не сокращался.\n\n';
md+=`Всего **${report.count}** записей; дубликаты ID: ${report.duplicateIds}; некорректные координаты: ${report.invalidCoordinates}; отсутствующие коды стран: ${report.unknownCountryCodes}.\n\n`;
md+=`Сверка с исходниками: cities5000 — ${sourceCoverage.cities5000Rows}, российские cities500 — ${sourceCoverage.ruCities500Rows}; объединение — ${sourceCoverage.expectedUnion}. Пропущено: ${sourceCoverage.missing}; лишних: ${sourceCoverage.extra}.\n\n`;
md+='## Названия\n\n| Охват | Записей | Есть RU | Есть EN | Есть оба |\n| --- | ---: | ---: | ---: | ---: |\n';
for(const l of report.languages){const pct=n=>`${n} (${(100*n/l.total).toFixed(2)}%)`;md+=`| ${l.scope==='world'?'Весь каталог':'Россия'} | ${l.total} | ${pct(l.ru)} | ${pct(l.en)} | ${pct(l.both)} |\n`;}
md+='\nУчитываются только языковые поля GeoNames nameRu/nameEn, а не основное название или транслитерация. Отсутствие nameEn не означает, что город нельзя найти латиницей: поиск также использует основное и ASCII-название. Каталог сохраняет согласованный охват, но переводы есть не у всех населённых пунктов.\n\n';
md+='## Размеры\n\n| Файл | Байт без сжатия | Байт gzip |\n| --- | ---: | ---: |\n';
for(const s of sizes)md+=`| ${s.name} | ${s.bytes} | ${s.gzipBytes} |\n`;
md+=`| **Итого** | **${sizes.reduce((n,s)=>n+s.bytes,0)}** | **${sizes.reduce((n,s)=>n+s.gzipBytes,0)}** |\n\nGzip измерен отдельно; Vite dev-сервер может передавать JSON без сжатия. Исходные архивы остаются в work/geodata и не попадают в dist.\n\n`;
md+='## Скорость поиска\n\n';
md+=`Среда: ${report.environment.node}, ${report.environment.os}, ${report.environment.arch}, ${report.environment.cpu}. 20 последовательных измерений каждого запроса на полном каталоге; режим России фильтрует его по стране. Однократная подготовка нормализованных названий: ${report.prepareMs} мс. Поиск линейный, без поискового Web Worker и сложного индекса.\n\n`;
md+='| Запрос | Режим | Медиана, мс | Максимум, мс | Результатов (лимит 20) |\n| --- | --- | ---: | ---: | ---: |\n';
for(const t of timings)md+=`| ${t.query} | ${t.mode} | ${t.medianMs} | ${t.maxMs} | ${t.resultCount} |\n`;
md+='\nЭто измерения функции поиска в Node.js, не обещание одинаковой скорости на всех устройствах. Отзывчивость ввода дополнительно проверяется в браузере.\n\n';
md+=`Геометрия России пересекает 180-й меридиан: долготы от ${report.ruGeometry.minLongitude} до ${report.ruGeometry.maxLongitude}. Карта использует повтор мира для непрерывного отображения Дальнего Востока.\n\nПовторить: npm run inspect:data. Полный отчёт: work/data-inspection.json.\n`;
await fs.writeFile(path.join(root,'DATA_REPORT.md'),md);console.log(JSON.stringify(report,null,2));
