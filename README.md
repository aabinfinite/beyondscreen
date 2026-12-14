# BeyondScreen

**A seat at the table for someone joining from home.**

When a family props a phone against a glass at dinner, the person on the call sees whatever happens to be in frame. If a grandchild starts telling a story at the other end of the table, someone has to turn the phone.

BeyondScreen is a tabletop telepresence robot concept designed for the [2026–27 Stanford Center on Longevity Design Challenge](https://longevity.stanford.edu/design-challenge/). It explores how a remote guest can direct their own attention and signal when they want to speak.

**[Try the 3D demo](https://aabinfinite.github.io/beyondscreen/)** · [Watch the video](https://www.youtube.com/watch?v=TGskWqGYyWw)

![BeyondScreen tabletop robot with a raised hand and the invitation candle](docs/assembled.png)

## Try Sunday dinner

Choose **Play the story** for a guided tour, or explore the scene yourself.

1. Select **We're ready** at the family’s table. A candle lights up at Rosa’s home to let her know dinner has started.
2. Select **Join** on her tablet. Choose a family member to turn the robot toward them.
3. Raise a hand, wave, or nod. Bring out the cake and join the toast.
4. Switch between Rosa’s seat and the table view to see how each gesture looks to the family.

## Hardware

[Download the two-page hardware overview](docs/hardware.pdf)

![Robot components showing the phone clamp, belt-driven tilt, gesture arm and rotating base](docs/robot.png)

![Candle components showing the translucent shell, LED, ESP32-C3 board and tray](docs/candle.png)

## How it works

The simulation runs in the browser. It uses animated characters and synthesized sound, with no camera, microphone, or live call.

- `main.js` coordinates the story, camera views, and robot gestures.
- `room.js` and `people.js` build the rooms and animate the family.
- `audio.js` generates sound effects with the Web Audio API.
- `assets/` contains the robot and candle models in binary glTF format.
