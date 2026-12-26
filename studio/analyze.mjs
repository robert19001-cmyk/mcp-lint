import { diffRecovery, auditRecovery, learnRecovery, checkRecordings } from '../src/outcome/index.ts';
import model from '../examples/outcome/orders/scenario.json';
import pending from '../examples/outcome/orders/in-flight.json';
import previous from '../examples/outcome/orders/before.json';
import broken from '../examples/outcome/orders/after.json';
import safe from '../examples/outcome/orders/redundant.json';
const tools = snapshot => Array.isArray(snapshot) ? snapshot : snapshot.tools;
self.onmessage = ({ data }) => {
  try {
    if (data.mode === 'learn') {
      self.postMessage({draft: learnRecovery(data.config, data.records)});
      return;
    }
    const scenario = data.model ?? (data.mode === 'pending' ? pending : model);
    const before = tools(data.before ?? previous);
    const after = tools(data.after ?? (data.mode === 'lost' ? broken : safe));
    const comparison = diffRecovery(scenario,before,after);
    const audit = scenario.actions.every(a => after.some(t => t.name === a.capability))
      ? auditRecovery(scenario,after) : null;
    const holdout = data.records ? checkRecordings(scenario, data.records) : null;
    self.postMessage({comparison,audit,holdout});
  } catch (e) { self.postMessage({error: e.name === 'ZodError' ? 'Check the structure of the model or settings.' : e.message}); }
};
