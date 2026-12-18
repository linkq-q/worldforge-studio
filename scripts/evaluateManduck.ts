import { manduckCases } from './manduckCases';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--manifest') {
  console.log(JSON.stringify(manduckCases, null, 2));
} else {
  const split = args.indexOf('--baseline');
  if (!args.length || split === 0 || split === args.length - 1 || args.some((s, i) => s.startsWith('-') && i !== split)) {
    console.error('npm run eval:manduck -- --manifest | <run...> [--baseline <run...>]');
    process.exitCode = 2;
  } else {
    const { evaluateManduckRuns } = await import('./manduckEvaluation');
    const report = evaluateManduckRuns(split < 0 ? args : args.slice(0, split), split < 0 ? [] : args.slice(split + 1));
    console.log(JSON.stringify(report, null, 2));
    if (report.errors.length > 0) process.exitCode = 1;
  }
}
