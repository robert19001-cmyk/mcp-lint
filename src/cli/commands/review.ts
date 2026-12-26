import type {Command} from 'commander';
import {loadFile} from '../../loaders/file-loader.js';
import {reviewRecovery,type RecoveryScenario} from '../../outcome/index.js';

export function registerReview(outcome:Command,read:(file:string)=>Promise<unknown>){
  outcome.command('review <scenario> <tools>')
    .description('Review one modeled recovery policy against an agent run and cost budget')
    .option('--losses <count>','Maximum ambiguous timeouts (0–3)','1')
    .option('--trace <file>','One chronological MCP run with explicit timeouts')
    .option('--costs <file>','Per-attempt USD cents and optional maximum')
    .option('--suggest','Search for one or two required fields that restore a plan')
    .option('--details','Include proposed tool and field names in local output')
    .action(async (model:string,tools:string,opts:{losses:string;trace?:string;costs?:string;suggest?:boolean;details?:boolean})=>{
      try{
        if(!/^[0-3]$/.test(opts.losses))throw Error();
        const report=reviewRecovery(await read(model) as RecoveryScenario,await loadFile(tools),{
          losses:Number(opts.losses),trace:opts.trace===undefined?undefined:await read(opts.trace),
          costs:opts.costs===undefined?undefined:await read(opts.costs),suggest:opts.suggest,details:opts.details,
        });
        process.stdout.write(JSON.stringify(report,null,2)+'\n');
        if(!report.passed)process.exitCode=2;
      }catch{
        process.stderr.write('Outcome review: invalid input or analysis limit. Check local files and cost coverage.\n');
        process.exitCode=1;
      }
    });
}
