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

## Blitz applause

The three short applause cues added in task 0055 use Freesound recordings
released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
The edits are also CC0. The numbers match the selected listening samples.

| Runtime file | Original recording | Duration |
| --- | --- | --- |
| `applause-01.ogg` | [jayfrosting — Applause 1.wav](https://freesound.org/people/jayfrosting/sounds/333387/) | 2.55 s |
| `applause-02.ogg` | [jayfrosting — Applause 2.wav](https://freesound.org/people/jayfrosting/sounds/333386/) | 2.45 s |
| `applause-04.ogg` | [kywr — small Applause](https://freesound.org/people/kywr/sounds/241985/) | 2.90 s |

Each edit joins the start and tail with a crossfade, filters low-frequency
rumble, fades out and targets −20 LUFS. The runtime files were encoded directly
from the edited stereo 48 kHz PCM masters with the Opus settings above. They
have no pre-compression MP3 in this archive.
