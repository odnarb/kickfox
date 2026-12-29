import type { Track } from './queue';
import type { usePlayer } from './usePlayer';
export type Player = ReturnType<typeof usePlayer>;
export const covers: number[] = [
  require('../assets/slipstream.jpg'),
  require('../assets/canopy.jpg'),
  require('../assets/sunspot.jpg'),
  require('../assets/foxfire.png'),
];
export const originals: Track[] = [
  {
    id: 'foxfire',
    title: 'Foxfire',
    artist: 'Arc Relay',
    duration: 118,
    src: require('../assets/foxfire.mp3'),
    cover: covers[3],
  },
  {
    id: 'slipstream',
    title: 'Slipstream',
    artist: 'Arc Relay',
    duration: 80,
    src: require('../assets/slipstream.mp3'),
    cover: covers[0],
  },
  {
    id: 'canopy',
    title: 'Canopy',
    artist: 'Moonwell Run',
    duration: 41,
    src: require('../assets/canopy.mp3'),
    cover: covers[1],
  },
  {
    id: 'sunspot',
    title: 'Sunspot',
    artist: 'Solar Jetty',
    duration: 76,
    src: require('../assets/sunspot.mp3'),
    cover: covers[2],
  },
].map((t) => ({ ...t, album: 'Kickfox Originals' }));
