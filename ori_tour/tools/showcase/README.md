# Showcase renders (deck and meeting material, not the app)

Offline Cycles renders of the figures for pitch decks and meeting papers, made
on a desktop GPU (an RTX 5070 Ti renders a fur frame in about 10 s). Nothing
here ships to phones: the app's figures are `assets/figures/`.

- `hair.py`: real strand fur (Blender particle hair, Principled Hair BSDF) for
  the woolly mammoth, grown on the coat by texture brightness (tusks, eyes,
  trunk and lower legs stay bare or sparse). The app cannot draw this; it is
  the look a future high-end device or a filmed splat aims at.
- `comp.py`: renders a figure over a transparent film with a shadow catcher,
  to be laid over a backdrop with ffmpeg (`overlay`).
  `blender -b --python comp.py -- <model> <out_prefix> <frames a:b:step> <clip|-> <cam_yaw> <dist> <cam_h> <shift_x> <sun_left_deg> <sun_elev> <spp>`;
  env `HAIR=1` grows fur, `SHY` shifts the frame, `SKY`, `SUN`, `LOOK` set the light.
- `walk.py`: the mammoth's Walk clip moving across open ground, the camera tracking.

Every composite is a mock-up and must be labelled as one ("render composited
over ORI footage, not a photo of the app"). Backdrops used so far are ORI's
own: `content/falls-park/backdrop.jpg` (ORI's Falls Park promo footage) and the mill
scene illustration (`content/falls-park/scenes/`).
