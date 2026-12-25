# Camera Grammar Reference for OpenDesign TV

## Shot Scale & Lens Pairing

| Shot Scale | Typical Lens | Best Use in AI Video | OpenDesign TV Preset Anchor |
| --- | --- | --- | --- |
| Extreme Wide / Establishing (EWS) | 21–24mm | World reveal, skyline, architectural scale | `cam-crane-reveal` |
| Wide / Full Body (WS) | 28–35mm | Blocking two characters, chase geography | `cam-handheld-chase` |
| Medium Shot (MS) | 50mm | Dialogue exchange, upper-body gestures | `comp-ots-confrontation` |
| Close-Up (CU) | 85mm f/1.4 | Emotional turn, spoken line, lip-sync target | `cam-dolly-in-closeup` |
| Insert / Detail (ECU) | 100mm macro | Clue reveal (ring, chip, blade, phone screen) | `rhythm-hook-3s` |

## Lighting & Atmosphere Vocabulary

- **Key / Rim Separation**: Cool cyan overcast rim light separating dark silhouette from rain mist; warm sodium-vapor key light from streetlamp off-frame left.
- **Practical Lights**: Neon signage reflection on wet asphalt, glowing phone screen illuminating cheekbones, holographic Tang lanterns casting amber patterns.
- **Temporal Cues**: Blue hour dusk, sodium-lit 2 AM alley, golden hour backlight flare, overcast diffused window light.

## Anti-Patterns to Strip From Draft Prompts

- Avoid stacking 3+ conflicting camera moves ("orbit 360 while zooming in and craning up").
- Avoid invisible inner thoughts ("he secretly regrets his past") without visible acting ("eyes drop to the cracked watch in his palm, jaw tightens").
- For `9:16` vertical delivery, keep faces and key props in the upper 70% so SRT subtitles never obscure the action.
