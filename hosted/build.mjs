import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
await mkdir('dist/server',{recursive:true});
await writeFile('dist/server/html.mjs','export default '+JSON.stringify(await readFile('index.html','utf8'))+';\n');
await copyFile('worker.mjs','dist/server/index.js');
await copyFile('full-audit.mjs','dist/server/full-audit.mjs');
await copyFile('page-evidence.mjs','dist/server/page-evidence.mjs');
await writeFile('dist/server/lighthouse-script.mjs','export default '+JSON.stringify(await readFile('lighthouse.mjs','utf8'))+';\n');
await copyFile('lighthouse.mjs','dist/server/lighthouse.mjs');
