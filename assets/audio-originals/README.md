# Original built-in audio

This directory preserves the exact MP3 files served by the application before
task 0045. It is intentionally outside `frontend/`, so neither the development
server nor the production frontend image publishes these originals.

The reviewed runtime encodings live in `frontend/public/sounds/`:

- `sig1`, `sig2`, `sig3`: MP3 at 96 Kbit/s;
- every other built-in track: stereo Ogg Opus at 64 Kbit/s VBR.

The candidates were generated with FFmpeg 4.4.2 without normalization,
downmixing or metadata:

```bash
ffmpeg -nostdin -i assets/audio-originals/sig1.mp3 \
  -map_metadata -1 -c:a libmp3lame -b:a 96k frontend/public/sounds/sig1.mp3

ffmpeg -nostdin -i assets/audio-originals/volchok.mp3 \
  -map_metadata -1 -c:a libopus -b:a 64k -vbr on -compression_level 10 \
  -application audio frontend/public/sounds/volchok.ogg
```

The same profile applies to the other files in each group. Do not edit these
archived originals when changing runtime delivery; create and review a new
candidate instead.
