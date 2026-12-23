# Software orchestrator

This is an agent for [OpenCode](https://opencode.ai). It takes a software task from the design to a checked result, and gives parts of the work to six subagents. This repository contains the agent and its setup for Windows, macOS, and Linux.

## Install

You need Node.js 20 or later, Git, and OpenCode 2 or later. Sign in to your model providers in OpenCode first. OpenChamber 2.11.2 or later is optional. It shows the approval page of the agent.

Run this command in a terminal:

```bash
npx github:mishael-o/software-orchestrator
```

You do not need a GitHub account. The setup does these steps:

1. It asks for the model of each role, and for an optional fallback.
2. It makes a backup of an older version, and installs the agent in `~/.config/opencode/agents/`.
3. It installs the skills [caveman](https://github.com/juliusbrussee/caveman) and [asd-ste100](https://github.com/danyuchn/asd-ste100-skill) if they are not installed.
4. It opens the installation of the [approval page](https://github.com/mishael-o/approval-page) in OpenChamber. Approve it there. Without OpenChamber, it installs only the skill, and the agent shows the list as text.

Then choose the agent `software-orchestrator` in OpenCode or OpenChamber.

## Update

- **Agent:** run the same command again. The setup remembers your models.
- **Skills:** run `npx skills update caveman asd-ste100 --global`.
- **Approval page:** open Settings, and then Extensions, in OpenChamber. Without OpenChamber, run `npx skills update approval-page --global`.

## Go back or remove

If you use the variable `XDG_CONFIG_HOME`, the setup uses its folder instead of `~/.config`.

To go back, copy the files from `~/.config/opencode/agent-backups/<date>/` to `~/.config/opencode/agents/`.

To remove the agent, remove these files from `~/.config/opencode/`:

- `agents/software-orchestrator.md`
- `agents/orchestrator/`
- `software-orchestrator.models.json`

## Change the setup

The setup is in `src/`, and it uses no packages. Run the tests with `npm test`. Do not change the files in `agent/`, because each new version of the agent replaces them.
