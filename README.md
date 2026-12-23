# AI agents

This repository contains agents for [OpenCode](https://opencode.ai), and one setup that installs each of them on Windows, macOS, and Linux.

| Agent | What it does |
| --- | --- |
| `software-orchestrator` | Takes a software task from the design to a checked result, with six subagents |

## Install

You need Node.js 20.12 or later, Git, and OpenCode 2 or later. Sign in to your model providers in OpenCode first. Some agents have an extension for OpenChamber. It is optional, and it needs OpenChamber 2.11.2 or later.

Run this command in a terminal. To see a list of the agents, do not write a name.

```bash
npx github:mishael-o/ai-agents software-orchestrator
```

The setup shows menus. You do not write model names.

| Key | What it does |
| --- | --- |
| Up, Down | Moves in a menu |
| Letters | Searches in the list of the models |
| Enter | Selects. If you press only Enter, you keep the models that the menu shows. |
| Escape | Goes back to the menu before. If there is none, it stops the setup. |
| Ctrl+C | Stops the setup. Before the installation starts, this changes nothing. |

If a model is not available on your computer, the setup uses the fallback of that role, and tells you. If the first model is available again later, the next run uses it again.

Then the setup makes a backup of an older version, and installs the agent in `~/.config/opencode/agents/`. It also installs the skills and the extensions of the agent. Then choose the agent in OpenCode or OpenChamber.

To install without questions, for example in a script, add `--yes`. The setup then uses your last models or the recommended models. It stops if a role has no model that is available.

## Update

- **Agent:** run the same command again. The setup remembers your models.
- **Skills:** run `npx skills update <skill> --global`. The names are in the `agent.json` of the agent.
- **Extensions:** open Settings, and then Extensions, in OpenChamber. Without OpenChamber, update the skill of the extension.

## Go back or remove

If you use the variable `XDG_CONFIG_HOME`, the setup uses its folder instead of `~/.config`.

To remove an agent, remove these files from `~/.config/opencode/`:

- `agents/<agent>.md`
- The role folders of the agent in `agents/`. The names are in `roleFolders` in its `agent.json`.
- `<agent>.models.json`

To go back to an older version, remove the agent. Then copy the files from `~/.config/opencode/agent-backups/<date>/` to `~/.config/opencode/agents/`.

## Add an agent

This example adds the agent `change-reviewer` with one subagent.

1. Write the agent in `agents/change-reviewer/files/change-reviewer.md`, and the subagent in `agents/change-reviewer/files/change-review/checker.md`. The [OpenCode documentation](https://opencode.ai/docs/agents) gives the form of these files.
2. Write the settings in `agents/change-reviewer/agent.json`.
3. Run `npm install` one time, and then `npm test`. The test finds mistakes, and installs each agent in a temporary folder.
4. Add the agent to the table at the start of this file.

```json
{
  "description": "Reviews a change",
  "version": "v1",
  "roleFolders": ["change-review"],
  "ask": ["lead", "roles", "fallbacks"],
  "hint": "Use a fast model for the checker.",
  "skills": [{ "name": "caveman", "source": "juliusbrussee/caveman" }],
  "extensions": [{ "id": "approval-page", "source": "https://github.com/mishael-o/approval-page.git", "skill": "approval-page" }]
}
```

Only `description` and `version` are necessary. The setup does nothing for a setting that you leave out.

| Setting | Content |
| --- | --- |
| `roleFolders` | The names of the folders in `files/` that contain subagents. Two agents cannot use the same name. |
| `ask` | The models that the user can choose: `lead`, `roles`, and `fallbacks`. |
| `hint` | One sentence that helps the user to choose the models. |
| `skills` | The `name` and the `source` of each skill. |
| `extensions` | The `id` and the `source` of each OpenChamber extension. Without OpenChamber, the setup installs only its `skill`, and shows the sentence in `without`. Both are optional. |

### Models that the user can choose

The setup reads and changes the models in `change-reviewer.md`. The effort after `#` is necessary if the model has efforts.

- `lead` is the line `model: provider/model#effort` at the start of the file.
- `roles` and `fallbacks` are in a table. The agent reads the table, and starts each subagent with its model. Copy this form exactly, with the backticks and the spaces. The name of a role has no spaces. If a role has no fallback, write `none, ask the user`.

```markdown
| Role | Subagent | Model | Fallback |
| --- | --- | --- | --- |
| checker | `change-review/checker` | `provider/model#high` | `provider/other-model#high` |
| writer | `change-review/writer` | `provider/model#low` | none, ask the user |
```
## License

[MIT](LICENSE). The skills and the extensions have their own licenses.
