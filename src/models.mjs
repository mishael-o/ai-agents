// Reads the available models one time, and lets the user choose one of them.
import { dim } from './ui.mjs';

// Returns a map from "provider/model" to its name and its efforts.
export const readModels = async (run, pause, onWait = () => {}) => {
  let data = [];
  // The list is empty for some seconds after OpenCode starts.
  for (let i = 0; i < 15 && !data.length; i++) {
    if (i) {
      onWait();
      await pause(2000);
    }
    data = JSON.parse(await run('opencode api get /api/model')).data ?? [];
  }
  const models = data.filter(model => model.enabled).map(model => {
    const id = `${model.providerID}/${model.id}`;
    return [id, { name: model.name ?? id, efforts: (model.variants ?? []).map(variant => variant.id) }];
  });
  if (!models.length) throw new Error('OpenCode has no models. Sign in to a provider in OpenCode, and start the setup again.');
  return new Map(models.sort(([a], [b]) => a.localeCompare(b)));
};

export const withoutEffort = name => name.split('#')[0];

// `name` is "provider/model#effort", or "provider/model" for a model without efforts.
export const isAvailable = (models, name) => {
  const [id, effort] = name.split('#');
  const efforts = models.get(id)?.efforts;
  return Boolean(efforts) && (effort === undefined ? !efforts.length : efforts.includes(effort));
};

// The value of the option "No fallback".
const NONE = 'none';

// Asks for a model and its effort. It returns '' for no fallback, and undefined if the user goes back.
export const pickModel = async ({ ui, models }, message, { current = '', recommended = '', exclude, isOptional }) => {
  const options = [...models].filter(([id]) => id !== exclude).map(([id, { name }]) => ({
    value: id,
    label: name === id ? id : `${name}  ${dim(id)}`,
    hint: id === withoutEffort(recommended) ? 'recommended' : undefined,
  }));
  if (isOptional) options.unshift({ value: NONE, label: 'No fallback', hint: 'the agent asks you if the model does not work' });
  const standard = [withoutEffort(current) || (isOptional ? NONE : ''), withoutEffort(recommended)].find(id => options.some(({ value }) => value === id));
  const id = await ui.search(message, options, standard);
  if (id === NONE) return '';
  if (!id) return undefined;

  const { name, efforts } = models.get(id);
  if (efforts.length < 2) return [id, ...efforts].join('#');
  const effortOf = choice => withoutEffort(choice) === id ? choice.split('#')[1] : undefined;
  const effort = await ui.select(`How much effort for ${name}?`, efforts.map(value => ({ value, hint: value === effortOf(recommended) ? 'recommended' : undefined })), [effortOf(current), effortOf(recommended), 'high'].find(value => efforts.includes(value)) ?? efforts.at(-1));
  return effort && `${id}#${effort}`;
};
