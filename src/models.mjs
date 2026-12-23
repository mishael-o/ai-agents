// Finds the available models, and asks the user for the model of each role.

// Returns a map from "provider/model" to the list of its efforts.
export const readModels = async (run, say, wait = 2000) => {
  let data = [];
  // The list is empty for some seconds after OpenCode starts.
  for (let i = 0; i < 15 && !data.length; i++) {
    if (i === 1) say('  Waiting for the models of OpenCode...');
    if (i) await new Promise(done => setTimeout(done, wait));
    data = JSON.parse(run('opencode api get /api/model')).data ?? [];
  }
  const models = data.filter(model => model.enabled).map(model => [`${model.providerID}/${model.id}`, (model.variants ?? []).map(variant => variant.id)]);
  if (!models.length) throw new Error('OpenCode has no models. Sign in to a provider in OpenCode, and start the setup again.');
  return new Map(models.sort(([a], [b]) => a.localeCompare(b)));
};

const isSame = (a, b) => a.toLowerCase() === b.toLowerCase();

export const withoutEffort = name => name.split('#')[0];

// Returns the correct spelling of "provider/model#effort". It returns undefined if this model or effort is not available.
export const findModel = (models, name) => {
  const [wantedModel, wantedEffort] = name.split('#');
  const model = [...models.keys()].find(key => isSame(key, wantedModel));
  if (!model) return undefined;
  const efforts = models.get(model);
  if (!efforts.length && wantedEffort === undefined) return model;
  const effort = efforts.find(value => isSame(value, wantedEffort ?? ''));
  return effort && `${model}#${effort}`;
};

// Shows the models that contain the text, and asks for one of them and for its effort. It returns undefined if the answer is not correct.
const selectModel = async ({ ask, say, models }, text, currentEffort) => {
  const found = [...models.keys()].filter(key => key.toLowerCase().includes(text.toLowerCase()));
  if (!found.length) {
    say('    No model has this text. Write a part of a name, such as "opus" or "gpt".');
    return undefined;
  }
  found.forEach((name, i) => say(`    ${i + 1}. ${name}`));
  const model = found[Number(await ask('    Number')) - 1];
  if (!model) {
    say('    This number is not in the list.');
    return undefined;
  }

  const efforts = models.get(model);
  if (!efforts.length) return model;
  const standard = [currentEffort, 'high'].find(effort => efforts.includes(effort)) ?? efforts.at(-1);
  while (true) {
    const name = findModel(models, `${model}#${await ask(`    Effort: ${efforts.join(', ')} [${standard}]`) || standard}`);
    if (name) return name;
    say('    This effort is not in the list.');
  }
};

// Asks for the model of a role. The Enter key keeps the current model. An empty result means that there is no fallback.
export const askModel = async (context, label, current, isOptional = false) => {
  const { ask, say, models } = context;
  const available = current && findModel(models, current);
  let hint = available || (current ? `${current} is not available` : 'none');
  if (isOptional && current && !available) hint += ', Enter for no fallback';
  while (true) {
    const answer = await ask(`  ${label} [${hint}]`);
    if (isOptional && answer === '-') return '';
    if (!answer && (available || isOptional)) return available || '';
    if (!answer) say('    This role needs a model. Write a part of a name, such as "opus" or "gpt".');
    const name = answer && (findModel(models, answer) ?? await selectModel(context, answer, current?.split('#')[1]));
    if (name) return name;
  }
};
