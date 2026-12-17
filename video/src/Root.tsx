import { Composition } from 'remotion'
import { Intro, INTRO_FRAMES } from './Intro'
import captured from './captured.json'

export const Root = () => (
  <Composition
    id="Intro"
    component={Intro}
    durationInFrames={INTRO_FRAMES}
    fps={captured.fps}
    width={captured.width}
    height={captured.height}
  />
)
