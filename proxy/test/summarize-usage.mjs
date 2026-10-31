import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export function summarizeUsage(jsonl,{since}={}){
 const cutoff=since===undefined?-Infinity:Date.parse(since);if(Number.isNaN(cutoff))throw new Error('Invalid --since ISO date');
 const totals={translate:{requests:0,hedge:0,prompt_tokens:0,completion_tokens:0},align:{requests:0,hedge:0,prompt_tokens:0,completion_tokens:0}};
 for(const line of jsonl.split('\n')){if(!line.trim())continue;const row=JSON.parse(line),total=totals[row.endpoint];if(!total||row.cached||Date.parse(row.ts)<cutoff)continue;total.requests++;total.hedge+=Number(row.hedge===true);for(const key of ['prompt_tokens','completion_tokens'])if(Number.isFinite(row[key]))total[key]+=row[key];}return totals;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),at=args.indexOf('--since');let since;if(at>=0){since=args[at+1];if(!since)throw new Error('--since requires an ISO date');args.splice(at,2);}
 if(args.length>1)throw new Error('Usage: summarize-usage.mjs [path] [--since ISO]');
 const summary=summarizeUsage(await readFile(args[0]||'/workspace/p0-dev/logs/tfirst-usage.jsonl','utf8'),{since});
 console.log(JSON.stringify(summary,null,2));
}
