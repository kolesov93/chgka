import { currentAppPath } from './appPaths.js';


export const BUILTIN_SOUND_SOURCES = Object.freeze({
  volchok: currentAppPath('sounds/volchok.ogg'),
  gong1: currentAppPath('sounds/gong1.ogg'),
  gong2: currentAppPath('sounds/gong2.ogg'),
  gong3: currentAppPath('sounds/gong3.ogg'),
  sig1: currentAppPath('sounds/sig1.mp3'),
  sig2: currentAppPath('sounds/sig2.mp3'),
  sig3: currentAppPath('sounds/sig3.mp3'),
  intro: currentAppPath('sounds/meeting.ogg'),
  applause1: currentAppPath('sounds/applause-01.ogg'),
  applause2: currentAppPath('sounds/applause-02.ogg'),
  applause4: currentAppPath('sounds/applause-04.ogg'),
  yes1: currentAppPath('sounds/yes1.ogg'),
  yes2: currentAppPath('sounds/yes2.ogg'),
  no1: currentAppPath('sounds/no1.ogg'),
  no2: currentAppPath('sounds/no2.ogg'),
  sector13: currentAppPath('sounds/sector13.ogg'),
  final: currentAppPath('sounds/final.ogg'),
  blackbox: currentAppPath('sounds/yashik.ogg'),
  tea: currentAppPath('sounds/tea.ogg'),
});
