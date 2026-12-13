# FlyBrain integration — phase 1

## What this change does

Adds an in-game **آزمایشگاه مغز مگس** button while the player is in the world. The button opens the original upstream FlyBrain browser simulation at https://flybrain.app/ in a separate tab.

The upstream project describes a browser-based leaky-integrate-and-fire simulation using 139,255 neurons and approximately 2.7 million connections from the FlyWire FAFB v783 connectome. This change does not copy, rewrite, simplify, or claim ownership of that neural model.

Upstream source: https://github.com/snedea/flybrain  
Upstream project site: https://flybrain.app/  
Upstream license: MIT (see the upstream repository's license file). FlyWire dataset attribution and terms remain applicable to the underlying data.

## Important boundary

**This is an access-point integration only.** The upstream simulation runs in its own tab. Its sensory inputs and neural/motor outputs are not yet connected to MM WORLD's Three.js scene, player entities, or multiplayer state. The MM WORLD game continues to run independently.

No game behavior is currently controlled by the fly brain. Do not describe this phase as a completed brain-to-game integration.

## Next engineering phase

A real closed-loop integration needs a documented and stable interface from the upstream simulator for:
1. sensory inputs sourced from MM WORLD (visual field, touch/contact, environmental cues);
2. neural simulation state and selected descending/motor outputs;
3. a controlled adapter that maps those outputs to a dedicated in-game fly entity;
4. fixed-step timing, performance limits, and multiplayer authority rules.

Before implementing that bridge, inspect and pin an upstream commit, audit all model/data attribution, and test the simulator in the target browsers. The game's current deployment is a static GitHub Pages site, so a server-side Python runtime cannot simply be assumed to exist.

## Safety and scientific scope

The upstream project is a computational connectome simulation, not a conscious digital animal and not a complete biologically validated organism. Its LIF neuron dynamics and behavioral mappings are model assumptions. The visual fly's behavior should not be presented as proof of biological consciousness or exact real-world behavior.
