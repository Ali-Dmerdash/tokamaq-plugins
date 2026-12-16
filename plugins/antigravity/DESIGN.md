# Antigravity

## Screens

AI draws Antigravity in the picker and in AI · Agents on the App 1:1 · AI
plugin page. This plugin supplies the mark, available models and login state.

## Models and effort

`agy models` lists a model once per effort level it supports, as `<model>-<level>`
("gemini-4-neon-high", "Gemini 4 Neon (High)"). The plugin gives AI one model per name
("gemini-4-neon", "Gemini 4 Neon") offering exactly the levels listed for it, weakest
first: Neon and Hydrogen take Low to XHigh, Carbon and the Claude models Low to High, the
Orchestrator models none. A turn runs `--model gemini-4-neon --effort high`, which `agy`
checks against the same list (it refuses a level a model does not have, and `--effort`
for a model without levels). Nothing is added to what the CLI printed: when it lists no
model, the agent says "Could not load Antigravity models. Try again." instead of offering
a stand-in list. The picker and Runner resolve old IDs such as `gemini-4-neon-low` to
Neon and Low while that variant is still listed. The next selection saves them separately.
`agy models` names no default level, so a new model starts on the current level if
it supports it, otherwise its first.

## Parts it offers

No view. The agent contract supplies setup, sign-in, turns and managed releases.

## What it adds to others

On supported Macs and Linux machines, managed setup downloads a separate CLI.
It checks Google's SHA-512 digest before extraction. Personal setup uses agy
from the machine. Windows uses personal setup only.

## If you change X, check Y

Check the AI tab and picker together after changing installation or sign-in.
The picker must not download a CLI just to display a row.

## Primitives used

AI owns the controls and renders the mark with AgentMark.
