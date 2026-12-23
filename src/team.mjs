// Lets the user choose the models of an agent and its roles. `choices` is the result of readChoices, and these functions change it.
import { isAvailable, pickModel, withoutEffort } from './models.mjs';
import { accent, dim, strong } from './ui.mjs';

const canChooseModel = (questions, role) => questions.includes(role === 'lead' ? 'lead' : 'roles');
const canChooseFallback = (questions, role) => role !== 'lead' && questions.includes('fallbacks');

// A fallback replaces a model that is not available, so it must be a different model.
const removeSameFallback = choice => {
  if (choice.fallback && withoutEffort(choice.fallback) === withoutEffort(choice.model)) choice.fallback = '';
};

// Copies the models that the user can choose, for example from the last time.
export const copyChoices = (choices, from, questions) => {
  for (const [role, choice] of Object.entries(choices)) {
    if (!from?.[role]) continue;
    if (canChooseModel(questions, role)) choice.model = from[role].model;
    if (canChooseFallback(questions, role)) choice.fallback = from[role].fallback;
    removeSameFallback(choice);
  }
};

// Uses the fallback of a role if its model is not available, and removes a fallback that is not available. It returns a line for each problem.
export const useAvailableModels = (models, choices, questions) => {
  const problems = [];
  for (const [role, choice] of Object.entries(choices)) {
    const { model, fallback } = choice;
    if (canChooseFallback(questions, role) && fallback && !isAvailable(models, fallback)) {
      choice.fallback = '';
      problems.push(`${role}: ${fallback} is removed as the fallback`);
    }
    if (isAvailable(models, model)) continue;
    if (canChooseModel(questions, role) && choice.fallback) {
      choice.model = choice.fallback;
      choice.fallback = '';
      problems.push(`${role}: ${choice.model} replaces ${model}`);
    } else problems.push(`${role}: ${model} has no replacement`);
  }
  return problems;
};

const isSame = (a, b) => a.model === b.model && a.fallback === b.fallback;

// Returns the choices for the next time. If the user keeps a replacement, this is the model before the replacement, because that model can come back.
export const choicesToSave = (choices, ...pairs) => Object.fromEntries(Object.entries(choices).map(([role, choice]) => {
  const pair = pairs.find(({ after }) => isSame(after[role], choice));
  return [role, pair ? pair.before[role] : choice];
}));

const changeRole = async (context, role, choice, recommended, questions, job) => {
  const { ui, models } = context;
  const jobLine = job ? `\n${dim(job)}` : '';
  if (canChooseModel(questions, role)) {
    const model = await pickModel(context, `Which model for ${accent(role)}?${jobLine}`, { current: choice.model, recommended: recommended.model });
    if (!model) return;
    choice.model = model;
    removeSameFallback(choice);
  }
  if (!canChooseFallback(questions, role)) return;
  if (models.size < 2) return ui.info('There is no other model for a fallback.');
  const fallback = await pickModel(context, `Which fallback for ${accent(role)}, if that model does not work?${jobLine}`, { current: choice.fallback, recommended: recommended.fallback, exclude: withoutEffort(choice.model), isOptional: true });
  if (fallback !== undefined) choice.fallback = fallback;
};

const CONTINUE = 'continue';
const RESET = 'reset';

// Shows one menu with all roles until the user continues. `jobs` maps a role to one sentence. It returns false if the user leaves the menu.
export const chooseTeam = async (context, choices, recommended, { ask: questions, hint, jobs }) => {
  const { ui, models } = context;
  const roles = Object.keys(choices).filter(role => canChooseModel(questions, role) || canChooseFallback(questions, role));
  const width = Math.max(...roles.map(role => role.length));
  if (hint) ui.info(hint);
  while (true) {
    const missing = roles.filter(role => canChooseModel(questions, role) && !isAvailable(models, choices[role].model));
    const options = roles.map(role => {
      const { model, fallback } = choices[role];
      const text = missing.includes(role) ? 'choose a model' : model + (fallback ? dim(`  or ${fallback}`) : '');
      return { value: role, label: `${role.padEnd(width)}  ${text}` };
    });
    if (!missing.length) options.unshift({ value: CONTINUE, label: strong('Looks good, continue') });
    const isRecommended = roles.every(role => isSame(choices[role], recommended[role]));
    if (!isRecommended) options.push({ value: RESET, label: 'Use the recommended models again' });

    const answer = await ui.select(missing.length ? `Choose a model for ${missing.join(', ')}` : 'Is this your team? Select a role to change its model', options, missing[0] ?? CONTINUE);
    if (!answer) return false;
    if (answer === CONTINUE) return true;
    if (answer === RESET) copyChoices(choices, recommended, questions);
    else await changeRole(context, answer, choices[answer], recommended[answer], questions, jobs[answer]);
  }
};
